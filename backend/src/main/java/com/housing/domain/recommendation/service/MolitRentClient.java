/** 국토교통부 임대료 외부 서비스를 호출합니다. */
package com.housing.domain.recommendation.service;

import com.housing.domain.recommendation.dto.NeighborhoodRecommendationRequest.BuildingType;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import org.w3c.dom.Element;
import org.xml.sax.SAXException;
import org.xml.sax.helpers.DefaultHandler;

import javax.xml.XMLConstants;
import javax.xml.parsers.DocumentBuilderFactory;
import javax.xml.parsers.ParserConfigurationException;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.math.BigDecimal;
import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.DateTimeException;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.YearMonth;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CompletionException;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ConcurrentMap;

/** Reads and normalizes one district and month of reported lease transactions. */
@Component
final class MolitRentClient {
    private static final String BASE_URL = "https://apis.data.go.kr/1613000/";
    private static final DateTimeFormatter DEAL_MONTH = DateTimeFormatter.ofPattern("uuuuMM");
    private static final int PAGE_SIZE = 1000;
    private static final int MAX_PAGES = 25;
    private static final Duration SUCCESS_TTL = Duration.ofMinutes(30);
    private static final Duration FAILURE_TTL = Duration.ofSeconds(30);

    private final HttpClient http;
    private final String serviceKey;
    private final Clock clock;
    private final ConcurrentMap<DistrictMarket, CachedRent> cache = new ConcurrentHashMap<>();

    @Autowired
    MolitRentClient(@Value("${MOLIT_RENT_API_KEY:}") String serviceKey) {
        this(serviceKey, HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(3)).build(), Clock.systemUTC());
    }

    MolitRentClient(String serviceKey, HttpClient http, Clock clock) {
        this.serviceKey = serviceKey.strip();
        this.http = http;
        this.clock = clock;
    }

    boolean isConfigured() {
        return !serviceKey.isEmpty();
    }

    List<RentTransaction> fetch(BuildingType buildingType, String districtCode, YearMonth month)
            throws IOException, InterruptedException {
        if (!isConfigured()) {
            throw new IOException("MOLIT rent API key is not configured");
        }
        if (!districtCode.matches("[0-9]{5}")) {
            throw new IllegalArgumentException("Expected a five-digit district code");
        }

        // 여러 달을 함께 조회하므로 달마다 따로 캐시합니다.
        DistrictMarket market = new DistrictMarket(buildingType, districtCode, month);
        CachedRent result;
        try {
            result = cache.compute(market, (key, previous) -> {
                if (previous != null && clock.instant().isBefore(previous.expiresAt())) {
                    return previous;
                }
                try {
                    List<RentTransaction> transactions = fetchAllPages(buildingType, districtCode, month);
                    return new CachedRent(month, clock.instant().plus(SUCCESS_TTL), transactions, null);
                } catch (IOException exception) {
                    return new CachedRent(month, clock.instant().plus(FAILURE_TTL), List.of(), exception.getMessage());
                } catch (InterruptedException exception) {
                    throw new CompletionException(exception);
                }
            });
        } catch (CompletionException exception) {
            if (exception.getCause() instanceof InterruptedException interrupted) {
                throw interrupted;
            }
            throw exception;
        }
        if (result.failure() != null) {
            throw new IOException(result.failure());
        }
        return result.transactions();
    }

    /** 전체 예산을 공유하는 호출은 캐시 잠금을 기다리지 않고 남은 시간 안에서만 조회한다. */
    List<RentTransaction> fetchWithinDeadline(BuildingType buildingType, String districtCode, YearMonth month,
                                             long deadlineNanos) throws IOException, InterruptedException {
        if (!isConfigured()) throw new IOException("MOLIT rent API key is not configured");
        if (!districtCode.matches("[0-9]{5}")) throw new IllegalArgumentException("Expected a five-digit district code");
        remaining(deadlineNanos);
        DistrictMarket market = new DistrictMarket(buildingType, districtCode, month);
        CachedRent cached = cache.get(market);
        if (cached != null && clock.instant().isBefore(cached.expiresAt())) {
            if (cached.failure() != null) throw new IOException(cached.failure());
            return cached.transactions();
        }
        List<RentTransaction> transactions = fetchAllPages(buildingType, districtCode, month, deadlineNanos);
        remaining(deadlineNanos);
        // 다른 조회의 compute가 캐시 잠금을 잡고 있을 수 있으므로 제한 시간 경로에서는 쓰지 않는다.
        return transactions;
    }

    private static Duration remaining(long deadlineNanos) throws IOException {
        long nanos = deadlineNanos - System.nanoTime();
        if (nanos <= 0) throw new IOException("MOLIT rental query deadline exceeded");
        return Duration.ofNanos(nanos);
    }

    private List<RentTransaction> fetchAllPages(BuildingType buildingType, String districtCode, YearMonth month)
            throws IOException, InterruptedException {
        return fetchAllPages(buildingType, districtCode, month, null);
    }

    private List<RentTransaction> fetchAllPages(BuildingType buildingType, String districtCode, YearMonth month, Long deadlineNanos)
            throws IOException, InterruptedException {
        List<RentTransaction> transactions = new ArrayList<>();
        int recordsRead = 0;
        for (int pageNo = 1; pageNo <= MAX_PAGES; pageNo++) {
            Duration remaining = deadlineNanos == null ? Duration.ofSeconds(5) : remaining(deadlineNanos);
            RentPage page = fetchPage(buildingType, districtCode, month, pageNo,
                    remaining.compareTo(Duration.ofSeconds(5)) < 0 ? remaining : Duration.ofSeconds(5));
            if (deadlineNanos != null) remaining(deadlineNanos);
            recordsRead += page.itemCount();
            transactions.addAll(page.transactions());
            if (recordsRead >= page.totalCount()) {
                return List.copyOf(transactions);
            }
            if (page.itemCount() == 0) {
                break;
            }
        }
        throw new IOException("Incomplete MOLIT rent response");
    }

    private RentPage fetchPage(BuildingType buildingType, String districtCode, YearMonth month, int page, Duration timeout)
            throws IOException, InterruptedException {
        String service = switch (buildingType) {
            case APARTMENT -> "RTMSDataSvcAptRent";
            case ROW_OR_MULTI_UNIT -> "RTMSDataSvcRHRent";
            case OFFICETEL -> "RTMSDataSvcOffiRent";
            case DETACHED_OR_MULTI_HOUSEHOLD -> "RTMSDataSvcSHRent";
        };
        String encodedKey = URLEncoder.encode(serviceKey, StandardCharsets.UTF_8);
        URI uri = URI.create(BASE_URL + service + "/get" + service + "?serviceKey=" + encodedKey
                + "&LAWD_CD=" + districtCode + "&DEAL_YMD=" + month.format(DEAL_MONTH)
                + "&pageNo=" + page + "&numOfRows=" + PAGE_SIZE);
        HttpRequest request = HttpRequest.newBuilder(uri).header("Accept", "application/xml")
                .timeout(timeout).GET().build();

        HttpResponse<byte[]> response;
        try {
            response = http.send(request, HttpResponse.BodyHandlers.ofByteArray());
        } catch (IOException exception) {
            throw new IOException("MOLIT rent request failed");
        }
        if (response.statusCode() != 200) {
            throw new IOException("MOLIT rent API returned HTTP " + response.statusCode());
        }
        return parsePage(response.body());
    }

    static RentPage parsePage(byte[] xml) throws IOException {
        Element root;
        try {
            var factory = DocumentBuilderFactory.newInstance();
            factory.setFeature("http://apache.org/xml/features/disallow-doctype-decl", true);
            factory.setAttribute(XMLConstants.ACCESS_EXTERNAL_DTD, "");
            factory.setAttribute(XMLConstants.ACCESS_EXTERNAL_SCHEMA, "");
            var parser = factory.newDocumentBuilder();
            parser.setErrorHandler(new DefaultHandler());
            root = parser.parse(new ByteArrayInputStream(xml)).getDocumentElement();
        } catch (ParserConfigurationException | SAXException | IOException exception) {
            throw new IOException("Invalid MOLIT rent XML response");
        }

        String result = text(root, "resultCode");
        if ("03".equals(result) || "003".equals(result)) {
            return new RentPage(0, 0, List.of());
        }
        if (!"000".equals(result) && !"00".equals(result)) {
            throw new IOException("MOLIT rent API rejected the request");
        }
        int totalCount;
        try {
            totalCount = Integer.parseInt(text(root, "totalCount"));
            if (totalCount < 0) {
                throw new NumberFormatException();
            }
        } catch (NumberFormatException exception) {
            throw new IOException("Missing or invalid MOLIT rent total count");
        }
        var items = root.getElementsByTagName("item");
        List<RentTransaction> transactions = new ArrayList<>();
        for (int i = 0; i < items.getLength(); i++) {
            Element item = (Element) items.item(i);
            String neighborhood = text(item, "umdNm");
            Long deposit = toWon(text(item, "deposit"));
            Long monthlyRent = toWon(text(item, "monthlyRent"));
            if (!neighborhood.isEmpty() && deposit != null && monthlyRent != null) {
                transactions.add(new RentTransaction(neighborhood, deposit, monthlyRent,
                        buildingName(item), nullableText(item, "jibun"),
                        positiveDecimal(text(item, "excluUseAr")),
                        integer(text(item, "floor")), positiveInteger(text(item, "buildYear")),
                        contractDate(item), nullableText(item, "sggCd"), nullableText(item, "contractType")));
            }
        }
        return new RentPage(totalCount, items.getLength(), List.copyOf(transactions));
    }

    private static String text(Element element, String name) {
        var node = element.getElementsByTagName(name).item(0);
        return node == null ? "" : node.getTextContent().strip();
    }

    private static String nullableText(Element item, String name) {
        String value = text(item, name);
        return value.isEmpty() ? null : value;
    }

    private static String buildingName(Element item) {
        // Apartment, officetel, and row-house responses use distinct name fields.
        for (String field : List.of("aptNm", "offiNm", "mhouseNm")) {
            String value = nullableText(item, field);
            if (value != null) return value;
        }
        return null;
    }

    private static BigDecimal positiveDecimal(String value) {
        try {
            BigDecimal amount = new BigDecimal(value);
            return amount.signum() > 0 ? amount : null;
        } catch (NumberFormatException exception) {
            return null;
        }
    }

    private static Integer integer(String value) {
        try {
            return Integer.valueOf(value);
        } catch (NumberFormatException exception) {
            return null;
        }
    }

    private static Integer positiveInteger(String value) {
        Integer number = integer(value);
        return number != null && number > 0 ? number : null;
    }

    private static LocalDate contractDate(Element item) {
        Integer year = positiveInteger(text(item, "dealYear"));
        Integer month = positiveInteger(text(item, "dealMonth"));
        Integer day = positiveInteger(text(item, "dealDay"));
        if (year == null || month == null || day == null) return null;
        try {
            return LocalDate.of(year, month, day);
        } catch (DateTimeException exception) {
            return null;
        }
    }

    private static Long toWon(String manwon) {
        try {
            long amount = Long.parseLong(manwon.replace(",", ""));
            return amount < 0 ? null : Math.multiplyExact(amount, 10_000L);
        } catch (NumberFormatException | ArithmeticException exception) {
            return null;
        }
    }

    // Keep only the latest requested month for each district and building type.
    private record DistrictMarket(BuildingType buildingType, String districtCode, YearMonth month) {
    }

    private record CachedRent(YearMonth month, Instant expiresAt, List<RentTransaction> transactions, String failure) {
    }

    record RentPage(int totalCount, int itemCount, List<RentTransaction> transactions) {
    }

    record RentTransaction(String neighborhood, long depositWon, long monthlyRentWon,
                           String buildingName, String lotNumber, BigDecimal exclusiveAreaSquareMeters,
                           Integer floor, Integer buildYear, LocalDate contractDate,
                           String districtCode, String contractType) {
        // Existing market aggregation and callers require only these three values.
        RentTransaction(String neighborhood, long depositWon, long monthlyRentWon) {
            this(neighborhood, depositWon, monthlyRentWon, null, null, null, null, null, null, null, null);
        }
    }
}
