package com.housing.domain.document.service;

import com.fasterxml.jackson.annotation.JsonIgnore;
import com.fasterxml.jackson.annotation.JsonInclude;
import com.housing.domain.document.dto.DocumentClassificationDto;
import com.housing.domain.document.enums.*;
import jakarta.annotation.PreDestroy;
import java.io.*;
import java.nio.file.*;
import java.security.*;
import java.text.Normalizer;
import java.time.*;
import java.util.*;
import java.util.concurrent.*;
import java.util.regex.Pattern;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.*;

@Service
public class DocumentDraftService {
    public static final int MAX_BYTES = 10 * 1024 * 1024;
    private static final Set<String> LEASE_FIELDS = Set.of("leaseType", "depositWon", "monthlyRentWon",
            "maintenanceFeeWon", "startDate", "endDate", "specialClauses");
    private static final Pattern PRIVATE = Pattern.compile(
            "@|https?:|주민번호|주민등록번호|연락처|전화번호|계좌번호|생년월일|성명|주[ ]*소[ :：]|(?:임대인|임차인|중개사)\\s*[:：]|"
            + "\\d+\\s*(?:동|호)|[가-힣]{2,4}\\s*(?:님|씨)\\b|\\d{2,}[-.]\\d{2,}[-.]\\d{3,}|\\p{Cf}");
    private static final Pattern STREET_NUMBER = Pattern.compile("[가-힣]+(?:로|길)\\d+");
    private static final Pattern CLAUSE_FEE = Pattern.compile(
            "(주차비|이용료|관리비|사용료)로(?=[1-9]\\d{0,2}(?:,\\d{3}){1,3}원(?:을|씩|이|의|에|[.,。]|$))");
    private final Map<String, Session> sessions = new ConcurrentHashMap<>();
    private final Semaphore workers = new Semaphore(2);
    private final ScheduledExecutorService timer = Executors.newSingleThreadScheduledExecutor(r -> {
        var thread = new Thread(r, "document-expiry");
        thread.setDaemon(true);
        return thread;
    });
    private final ObjectMapper mapper;
    private final DocumentClassificationService classifier = new DocumentClassificationService();
    private final Path script;
    private final DocumentModelWarmup warmup;

    public DocumentDraftService(ObjectMapper mapper, @Value("${app.document.ocr-script:}") String path,
                                DocumentModelWarmup warmup) {
        this.mapper = mapper;
        this.warmup = warmup;
        // Gradle runs in backend/, while an IDE may start Spring from the repository root.
        Path entry = Path.of("document-ocr/read.mjs");
        if (path.isBlank() && !Files.isRegularFile(entry)) entry = Path.of("backend").resolve(entry);
        this.script = (path.isBlank() ? entry : Path.of(path)).toAbsolutePath().normalize();
        timer.scheduleAtFixedRate(() -> sessions.values().removeIf(s -> s.expires.isBefore(Instant.now())),
                1, 1, TimeUnit.MINUTES);
    }

    @PreDestroy void shutdown() { timer.shutdownNow(); sessions.clear(); }

    private static final class Session {
        final String owner, fingerprint;
        final Instant expires = Instant.now().plusSeconds(900);
        int retries;
        Draft current;
        Session(String owner, String fingerprint) { this.owner = owner; this.fingerprint = fingerprint; }
    }

    // 좌표와 표 원문은 OCR 프로세스 안에서만 사용한다.
    @JsonInclude(JsonInclude.Include.NON_NULL)
    public record Detail(String section, Integer rank, String date, Long maximumWon, Integer targetRank, String event) {
        boolean matches(String text, int page) {
            if (date != null) {
                if (!date.matches("(19|20)[0-9]{2}-[0-9]{2}-[0-9]{2}")) return false;
                try { LocalDate.parse(date); } catch (DateTimeException e) { return false; }
            }
            if (event != null) {
                if (section != null || rank != null || maximumWon != null || targetRank != null) return false;
                return switch (event) {
                    case "MARK" -> page == 1 && date == null && text.equals("위반건축물");
                    case "DESIGNATE" -> date != null && text.equals("위반건축물지정");
                    case "RELEASE" -> date != null && text.matches("위반건축물(표시)?해제");
                    case "MAIN_USE" -> date == null && text.matches("제[12]종근린생활시설|근린생활시설|단독주택|공동주택|다가구주택|다세대주택|다중주택|연립주택|아파트|오피스텔|업무시설|숙박시설");
                    default -> false;
                };
            }
            if (date == null || rank == null || rank < 1 || rank > 9999) return false;
            if ("A".equals(section)) return targetRank == null && maximumWon == null &&
                    text.matches("소유권이전|소유권보존|압류|가압류|임의경매개시결정|강제경매개시결정");
            if (!"B".equals(section)) return false;
            if (text.equals("설정등기말소"))
                return maximumWon == null && targetRank != null && targetRank > 0 && targetRank < rank;
            return text.equals("근저당권설정") && targetRank == null &&
                    (maximumWon == null || maximumWon >= 1000 && maximumWon <= 999_999_999_999L);
        }
    }
    @JsonInclude(JsonInclude.Include.NON_NULL)
    public record Observation(int page, int line, String text, Detail detail) {
        public Observation(int page, int line, String text) { this(page,line,text,null); }
        public Observation {
            if (detail != null && (text == null || !detail.matches(text,page))) detail = null;
        }
    }
    public record Draft(String id, int retryCount, String itemId, DocumentClassificationDto classification,
                        Map<String,String> fields, byte[] pdf, @JsonIgnore List<Observation> observations) {
        public Draft {
            observations = permittedObservations(observations, classification.documentTypeCode());
        }
        public Draft(String id, int retryCount, String itemId, DocumentClassificationDto classification,
                     Map<String,String> fields, byte[] pdf) {
            this(id, retryCount, itemId, classification, fields, pdf, List.of());
        }
    }

    private static final Pattern REGISTER_TEXT = Pattern.compile(
            "소유권이전|소유권보존|가압류|압류|가처분|강제경매개시결정|임의경매개시결정|근저당권설정|전세권설정|임차권등기|신탁등기|"
            + "설정등기말소|등기말소|말소등기|채권최고액(?::?금?(?:[1-9][0-9]{0,2}(?:,[0-9]{3}){1,3}|[1-9][0-9]{3,11})원)?");
    private static final Pattern BUILDING_TEXT = Pattern.compile(
            "위반건축물(?:표시해제|지정|해제)?|시정완료|무단(?:증축|대수선|용도변경)|주용도|건축면적|전유부분|건축물현황|사용승인일|"
            + "(?:제[12]종)?근린생활시설|단독주택|공동주택|다가구주택|다세대주택|다중주택|연립주택|아파트|오피스텔|업무시설|숙박시설");

    private static List<Observation> permittedObservations(List<Observation> entries, DocumentType type) {
        if (type != DocumentType.REAL_ESTATE_REGISTER && type != DocumentType.BUILDING_REGISTER) return List.of();
        if (entries == null || entries.size() > 500) return List.of();
        var permitted = type == DocumentType.REAL_ESTATE_REGISTER ? REGISTER_TEXT : BUILDING_TEXT;
        return entries.stream().filter(e -> e != null && e.page() >= 1 && e.page() <= 10
                && e.line() >= 1 && e.line() <= 80000 && e.text() != null && e.text().length() <= 40
                && permitted.matcher(e.text()).matches()).toList();
    }

    private Detail readDetail(JsonNode node) {
        if (!node.isObject()) return null;
        for (String key : node.propertyNames()) {
            var value = node.path(key);
            boolean valid = switch (key) {
                case "rank", "targetRank" -> value.isIntegralNumber() && value.canConvertToInt();
                case "maximumWon" -> value.isIntegralNumber() && value.canConvertToLong();
                case "section", "date", "event" -> value.isString() && value.asString().length() <= 10;
                default -> false;
            };
            if (!valid) return null;
        }
        return mapper.treeToValue(node, Detail.class);
    }

    private List<Observation> observations(JsonNode raw) {
        var entries = raw.path("observations");
        if (!entries.isArray() || entries.size() > 500) return List.of();
        var result = new ArrayList<Observation>();
        for (var entry : entries) {
            if (!entry.path("page").isIntegralNumber() || !entry.path("line").isIntegralNumber()) continue;
            int page = entry.path("page").asInt(0), line = entry.path("line").asInt(0);
            String text = entry.path("text").stringValue("");
            result.add(new Observation(page, line, text, readDetail(entry.path("detail"))));
        }
        return List.copyOf(result);
    }

    public record Confirmation(String id, int retryCount, boolean confirmed, Map<String,String> fields,
                               String previousFileId) {}

    static ResponseStatusException invalid(String message) {
        return new ResponseStatusException(HttpStatus.BAD_REQUEST, message);
    }

    private Session session(String user, String id) {
        var s = id == null ? null : sessions.get(id);
        if (s == null || !s.owner.equals(user) || s.expires.isBefore(Instant.now()))
            throw new ResponseStatusException(HttpStatus.GONE, "검토 시간이 지났어요. 파일을 다시 선택하세요.");
        return s;
    }

    public void cancel(String user, String id) {
        var s = session(user, id);
        synchronized (s) { sessions.remove(id, s); }
    }

    public <T> T confirm(String user, Confirmation request, java.util.function.Function<Draft,T> save) {
        var s = session(user, request.id());
        synchronized (s) {
            if (!request.confirmed() || s.current == null || s.current.retryCount() != request.retryCount()
                    || sessions.get(request.id()) != s) throw invalid("현재 마스킹본을 확인해 주세요.");
            T result = save.apply(s.current);
            sessions.remove(request.id(), s);
            return result;
        }
    }

    public Draft read(String user, String itemId, String id, InputStream input) throws IOException {
        if (itemId != null && (ChecklistItemType.fromTarget(itemId).isEmpty() || "tax".equals(itemId)))
            throw invalid("올바른 서류 용도를 선택하세요.");
        if (!workers.tryAcquire()) throw new ResponseStatusException(HttpStatus.TOO_MANY_REQUESTS, "잠시 후 다시 시도하세요.");
        try {
            byte[] bytes = input.readNBytes(MAX_BYTES + 1);
            if (bytes.length == 0 || bytes.length > MAX_BYTES) throw invalid("파일당 최대 10MB까지 가능해요.");
            String digest;
            try { digest = HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes)); }
            catch (NoSuchAlgorithmException impossible) { throw new IllegalStateException(impossible); }
            boolean first = id == null;
            if (first) {
                if (sessions.size() >= 16 || sessions.values().stream().filter(s -> s.owner.equals(user)).count() >= 3)
                    throw new ResponseStatusException(HttpStatus.TOO_MANY_REQUESTS, "진행 중인 검토를 끝내거나 만료 후 다시 시도해 주세요.");
                id = UUID.randomUUID().toString();
                sessions.put(id, new Session(user, digest));
            }
            var s = session(user,id);
            synchronized (s) {
                if (!s.fingerprint.equals(digest) || (!first && (s.current == null || !Objects.equals(itemId,s.current.itemId()))))
                    throw invalid("같은 서류로만 재인식할 수 있어요.");
                if (s.retries >= 3) throw new ResponseStatusException(HttpStatus.TOO_MANY_REQUESTS,"재인식은 3회까지 가능해요.");
                if (!first) s.retries++;
                try {
                    var raw = recognize(bytes, s.retries);
                    // 구버전 외부 판독기만 text를 반환한다. 새 판독기의 보류 결과를 재분류하지 않는다.
                    var result = raw.has("classification") ? classifier.classify(raw.path("classification"))
                            : classify(raw.path("text").stringValue(""));
                    var masked = Base64.getDecoder().decode(raw.path("pdf").stringValue(""));
                    if (masked.length < 5 || masked.length > MAX_BYTES || masked[0] != '%') throw invalid("마스킹 실패");
                    var fields = new LinkedHashMap<String,String>();
                    for (var key : allowedFields(result.documentTypeCode(), itemId)) {
                        String value = raw.path("fields").path(key).stringValue("");
                        try { fields.put(key, checked(key,value)); }
                        catch (ResponseStatusException rejected) { fields.put(key,""); }
                    }
                    s.current = new Draft(id,s.retries,itemId,result,Map.copyOf(fields),masked,
                            observations(raw));
                    warmup.request(result, itemId);
                    return s.current;
                } catch (RuntimeException failure) {
                    if (first) sessions.remove(id,s);
                    throw failure;
                }
            }
        } finally { workers.release(); }
    }

    JsonNode recognize(byte[] bytes, int retry) {
        if (!Files.isRegularFile(script))
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "OCR 실행 파일 경로를 확인해 주세요.");
        Process process = null;
        ScheduledFuture<?> timeout = null;
        try {
            var runner = new ProcessBuilder("node", "--max-old-space-size=384", script.toString(), String.valueOf(retry))
                    .redirectError(ProcessBuilder.Redirect.DISCARD);
            runner.environment().keySet().removeIf(key -> !Set.of("PATH","SYSTEMROOT","TEMP","TMP","WINDIR",
                    "LOCALAPPDATA","USERPROFILE").contains(key.toUpperCase(Locale.ROOT)));
            process = runner.start();
            timeout = timer.schedule(process::destroyForcibly, 100, TimeUnit.SECONDS);
            try (var out = process.getOutputStream()) { out.write(bytes); }
            var response = process.getInputStream().readNBytes(16 * 1024 * 1024);
            if (response.length >= 16 * 1024 * 1024 || process.waitFor()!=0) throw invalid("문자를 읽지 못했어요. 선명한 문서 10쪽 이하로 다시 시도하세요.");
            return mapper.readTree(response);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw invalid("인식이 중단됐어요.");
        } catch (IOException e) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE,"로컬 OCR 실행 환경을 확인해 주세요.");
        } finally {
            if (timeout != null) timeout.cancel(false);
            if (process != null && process.isAlive()) process.destroyForcibly();
        }
    }

    static DocumentClassificationDto classify(String text) {
        String compact = text.replaceAll("\\s+", "");
        String head = compact.substring(0,Math.min(compact.length(),300));
        var found = new ArrayList<DocumentClassificationDto>();
        for (var type : DocumentType.values()) {
            if (type == DocumentType.UNKNOWN) continue;
            boolean title = head.contains(type.checklistName().replace(" ","")) || switch (type) {
                case LEASE_CONTRACT -> head.contains("임대차표준계약서");
                case REAL_ESTATE_REGISTER -> head.contains("등기사항전부증명서");
                case EMPLOYMENT_CERTIFICATE -> head.contains("재직증명서");
                case INCOME_CERTIFICATE -> head.contains("소득금액증명") || head.contains("원천징수영수증");
                case IDENTITY_DOCUMENT -> head.contains("주민등록증") || head.contains("여권") || head.contains("운전면허증");
                case RESIDENT_REGISTRATION -> head.contains("주민등록표등본");
                case NATIONAL_TAX_CERTIFICATE -> head.contains("납세증명서") && head.contains("국세") && !head.contains("지방세");
                default -> false;
            };
            var evidence = type.evidenceLabels().stream().filter(v -> compact.contains(v.replace(" ",""))).sorted().toList();
            if (title && !evidence.isEmpty()) found.add(new DocumentClassificationDto(type,type.checklistName(),evidence,false,null));
        }
        return found.size()==1 ? found.get(0) : new DocumentClassificationDto(DocumentType.UNKNOWN,null,List.of(),true,"종류 확인 필요");
    }

    static Set<String> allowedFields(DocumentType type, String itemId) {
        if (type == DocumentType.LEASE_CONTRACT || (type == DocumentType.UNKNOWN && "2".equals(itemId))) return LEASE_FIELDS;
        if (type == DocumentType.TRANSFER_RECEIPT) return Set.of("transferWon");
        return Set.of();
    }

    private static boolean containsPrivateInfo(String key, String value) {
        String compact = value.replaceAll("\\s+", "");
        if (PRIVATE.matcher(value).find() || PRIVATE.matcher(compact).find()) return true;
        // 특약의 '이용료로 30,000원'에서 조사 '로'만 도로명 검사에서 구분한다.
        // 나머지 주소와 개인정보 검사는 유지하고 반환할 원문에는 손대지 않는다.
        String addressText = "specialClauses".equals(key)
                ? CLAUSE_FEE.matcher(compact).replaceAll("$1·") : compact;
        return STREET_NUMBER.matcher(addressText).find();
    }

    public static String checked(String key, String raw) {
        if (raw == null || raw.length()>3000) throw invalid("입력 길이를 확인하세요.");
        String value=Normalizer.normalize(raw.strip(),Normalizer.Form.NFKC);
        if (value.indexOf(0) >= 0) throw invalid("지원하지 않는 문자가 포함되어 있어요.");
        if (value.isBlank()) return "";
        if (key.endsWith("Won")) {
            if (!value.matches("0|[1-9][0-9]{0,11}") || value.matches("01[016789].*")) throw invalid("금액은 원 단위 숫자로 입력하세요.");
        } else if (key.endsWith("Date")) {
            try { LocalDate.parse(value); } catch (DateTimeException e) {throw invalid("날짜를 확인하세요.");}
        } else if ("leaseType".equals(key)) {
            if (!Set.of("JEONSE","MONTHLY").contains(value)) throw invalid("계약 유형을 확인하세요.");
        } else if (!Set.of("specialClauses","revisionRequest").contains(key)
                || containsPrivateInfo(key, value)
                || value.matches("(?s).*(?:임대인|임차인|성명|집주인|대리인)\\s+[가-힣]{2,4}(?:\\s|$).*")
                || Pattern.compile("\\d{7}").matcher(value.replaceAll("\\b\\d{1,3}(?:,\\d{3})+\\s*원","").replaceAll("[^0-9\\n]","")).find()) {
            throw invalid("입력 내용에 개인정보가 포함됐는지 확인해 주세요.");
        }
        return value;
    }
}
