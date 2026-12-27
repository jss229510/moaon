/** 정책 목록 데이터를 다른 모델로 변환합니다. */
package com.housing.domain.policy.service;

import com.housing.domain.policy.dto.PolicyLibraryResponse.Item;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.time.format.DateTimeParseException;
import java.util.ArrayList;
import java.util.List;
import java.util.regex.Pattern;
import tools.jackson.databind.JsonNode;

import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.Map;
import java.util.Set;

import com.housing.domain.policy.dto.PolicyLibraryResponse.ApplicantSummary;

/**
 * Keeps provider-specific field names out of the UI. Missing dates never imply
 * an open application.
 */
public final class PolicyLibraryMapper {
    private PolicyLibraryMapper() {
    }

    public static String text(JsonNode node, String... names) {
        for (String name : names) {
            JsonNode value = node.path(name);
            if (!value.isMissingNode() && !value.isNull() && !value.asText().isBlank()) {
                return value.asText().strip();
            }
        }
        return "";
    }

    public static List<JsonNode> rows(JsonNode root, String field) {
        List<JsonNode> rows = new ArrayList<>();
        collect(root, field, rows);
        return rows;
    }

    private static void collect(JsonNode node, String field, List<JsonNode> rows) {
        if (node.isArray()) {
            node.forEach(child -> collect(child, field, rows));
        } else if (node.isObject()) {
            JsonNode target = node.path(field);
            if (target.isArray())
                target.forEach(rows::add);
            else if (target.isObject())
                rows.add(target);
            else
                node.forEach(child -> collect(child, field, rows));
        }
    }

    public static Item youth(JsonNode node) {
        String title = text(node, "plcyNm");
        String middle = text(node, "mclsfNm");
        String period = text(node, "aplyYmd");
        String minimum = text(node, "sprtTrgtMinAge"), maximum = text(node, "sprtTrgtMaxAge");
        String age = !minimum.isBlank() && !maximum.isBlank() && !"0".equals(maximum)
                ? "연령: " + minimum + "~" + maximum + "세 (세부 기준은 원문 확인)"
                : "";
        String eligibility = String.join("\n", List.of(age, text(node, "earnEtcCn"),
                text(node, "addAplyQlfcCndCn"), text(node, "ptcpPrpTrgtCn"))).strip();
        String organization = text(node, "sprvsnInstCdNm", "operInstCdNm", "rgtrInstCdNm");
        String region = regionFromCodes(text(node, "zipCd"));
        String url = safeUrl(text(node, "refUrlAddr1", "aplyUrlAddr", "refUrlAddr2"));
        if (url.isBlank())
            url = "https://www.youthcenter.go.kr/youngPlcyUnif/youngPlcyUnifDtl?plcyNo=" + text(node, "plcyNo");
        // Business dates and application dates have different meanings; do not
        // substitute one for the other.
        String status = periodStatus(period);
        return new Item("youth-" + text(node, "plcyNo"), title, organization, "youth", category(title + " " + middle),
                region, text(node, "plcyExplnCn"), eligibility, text(node, "plcySprtCn"),
                text(node, "plcyAplyMthdCn"), text(node, "sbmsnDcmntCn"), period, status,
                text(node, "frstRegDt"), text(node, "lastMdfcnDt"), url, "");
    }

    public static Item lh(JsonNode node) {
        JsonNode detail = node.path("detail");

        String title = text(node, "PAN_NM");

        String status = switch (text(node, "PAN_SS")) {
            case "접수중" -> "접수중";
            case "접수마감" -> "마감";
            default -> "공고 확인";
        };

        // 단지 정보 조립
        List<String> complexes = new ArrayList<>();

        for (JsonNode row : rows(detail, "dsSbd")) {
            String name = text(row, "LCC_NT_NM", "BZDT_NM");
            String address = text(row, "LGDN_ADR", "LCT_ARA_ADR");
            String area = text(row, "DDO_AR", "MIN_MAX_RSDN_DDO_AR");

            String information = String.join("\n", name, address, area.isBlank() ? "" : "면적: " + area + "㎡").strip();

            if (!information.isBlank()) {
                complexes.add(information);
            }
        }

        // 청약 일정 조립
        List<String> schedules = new ArrayList<>();

        for (JsonNode row : rows(detail, "dsSplScdl")) {
            String name = text(row, "SBD_LGO_NM");
            String start = text(row, "SBSC_ACP_ST_DT");
            String end = text(row, "SBSC_ACP_CLSG_DT");

            if (!start.isBlank() && !end.isBlank()) {
                schedules.add(name + "\n" + start + " ~ " + end);
            }
        }

        // 안내 및 문의처 조립
        List<String> instructions = new ArrayList<>();

        for (JsonNode row : rows(detail, "dsCtrtPlc")) {
            String guide = text(row, "SIL_OFC_GUD_FCTS");
            String phone = text(row, "SIL_OFC_TLNO");

            if (!guide.isBlank()) {
                instructions.add(guide);
            }

            if (!phone.isBlank()) {
                instructions.add("문의: " + phone);
            }
        }

        // 첨부파일 목록 및 대표 URL 결정
        List<String> attachments = new ArrayList<>();

        String url = safeUrl(text(node, "DTL_URL"));

        for (JsonNode row : rows(detail, "dsAhflInfo")) {
            String filename = text(row, "CMN_AHFL_NM");
            String fileType = text(row, "SL_PAN_AHFL_DS_CD_NM");
            String fileUrl = safeUrl(text(row, "AHFL_URL"));

            if (!filename.isBlank()) {
                attachments.add(filename);
            }

            if (fileType.equals("공고문(PDF)") && !fileUrl.isBlank()) {
                url = fileUrl;
            }
        }

        JsonNode extraction = node.path("extracted_requirements");
        JsonNode lhDisplay = extraction.path("lhDisplay");
        String extractedEligibility = formatLhRequirements(
                extraction, "eligibility", "category");
        String extractedDocuments = formatLhRequirements(
                extraction, "documents", "name");

        return new Item(
                "lh-" + text(node, "PAN_ID")
                        + "-" + text(node, "AIS_TP_CD")
                        + "-" + title,
                title,
                "한국토지주택공사",
                "lh",
                "공공임대",
                text(node, "CNP_CD_NM"),
                text(node, "AIS_TP_CD_NM", "UPP_AIS_TP_NM"),
                extractedEligibility.isBlank()
                        ? "입주 자격은 모집공고 원문에서 확인해 주세요."
                        : extractedEligibility,

                String.join("\n\n", complexes),
                String.join("\n\n", instructions),
                extractedDocuments,
                String.join("\n\n", schedules),
                status,
                text(node, "PAN_NT_ST_DT"),
                text(node, "PAN_NT_ST_DT"),
                url.isBlank() ? "https://apply.lh.or.kr/" : url,
                String.join("\n", attachments),
                readApplicantSummaries(extraction),
                lhDisplay.isObject() ? lhDisplay : null);
    }

    private static List<ApplicantSummary> readApplicantSummaries(JsonNode extraction) {
        JsonNode summaries = extraction.path("applicant_summaries");
        if (!summaries.isArray()) {
            return List.of();
        }

        List<ApplicantSummary> result = new ArrayList<>();
        for (JsonNode summary : summaries) {
            String group = text(summary, "applicant_group");
            String eligibility = text(summary, "eligibility_summary");
            String documents = text(summary, "documents_summary");

            if (!group.isBlank() && !eligibility.isBlank() && !documents.isBlank()) {
                result.add(new ApplicantSummary(group, eligibility, documents));
            }
        }
        return result;
    }

    private static String formatLhRequirements(
            JsonNode extraction, String arrayField, String labelField) {
        JsonNode items = extraction.path(arrayField);
        if (!items.isArray()) {
            return "";
        }

        Map<String, Map<String, Set<String>>> groups = new LinkedHashMap<>();
        for (JsonNode item : items) {
            String label = text(item, labelField);
            if (label.isBlank()) {
                continue;
            }

            String group = text(item, "applicant_group");
            if (group.isBlank()) {
                group = "대상 미기재";
            } else if ("청년 계층".equals(group)) {
                group = "청년계층";
            }

            String condition = text(item, "condition");
            Set<String> pages = new LinkedHashSet<>();
            for (JsonNode evidence : item.path("evidence")) {
                String page = text(evidence, "page");
                if (!page.isBlank()) {
                    pages.add(page);
                }
            }

            String file = text(extraction.path("files"), text(item, "file_id"));
            String reference = pages.isEmpty() ? ""
                    : " [" + (file.isBlank() ? "공고문" : file)
                    + " " + String.join(", ", pages) + "쪽]";

            groups.computeIfAbsent(group, key -> new LinkedHashMap<>())
                    .computeIfAbsent(label, key -> new LinkedHashSet<>())
                    .add((condition + reference).strip());
        }

        List<String> sections = new ArrayList<>();
        groups.forEach((group, labels) -> {
            List<String> lines = new ArrayList<>();
            lines.add("[" + group + "]");
            labels.forEach((label, conditions) -> {
                lines.add("- " + label);
                for (String condition : conditions) {
                    if (!condition.isBlank()) {
                        lines.add("  · " + condition);
                    }
                }
            });
            sections.add(String.join("\n", lines));
        });

        String result = String.join("\n\n", sections);
        if (!result.isBlank() && "NEEDS_REVIEW".equals(text(extraction, "status"))) {
            return "자동 추출 결과 · 검토 필요. 정확한 내용은 공고 원문을 확인해 주세요.\n\n"
                    + result;
        }
        return result;
    }

    public static String category(String value) {
        if (Pattern.compile("이사|중개|복비").matcher(value).find())
            return "이사·중개비";
        if (Pattern.compile("보증금|보증료|대출|이자|전세자금").matcher(value).find())
            return "전세·금융";
        if (Pattern.compile("임대|행복주택|기숙사|공공주택").matcher(value).find())
            return "공공임대";
        if (Pattern.compile("월세|주거급여").matcher(value).find())
            return "월세·주거비";
        return "기타 주거지원";
    }

    public static String periodStatus(String value) {
        if (value.strip().equals("상시") || value.strip().equals("상시 신청"))
            return "상시";
        var dates = Pattern.compile("(?<!\\d)(20\\d{2})[.\\-/]?(\\d{2})[.\\-/]?(\\d{2})(?!\\d)").matcher(value);
        List<LocalDate> parsed = new ArrayList<>();
        while (dates.find()) {
            try {
                parsed.add(LocalDate.parse(dates.group(1) + dates.group(2) + dates.group(3),
                        DateTimeFormatter.BASIC_ISO_DATE));
            } catch (DateTimeParseException ignored) {
                return "공고 확인";
            }
        }
        // Multiple rounds cannot safely be reduced to a single continuous application
        // window.
        if (parsed.size() != 2)
            return "공고 확인";
        LocalDate today = LocalDate.now(ZoneId.of("Asia/Seoul"));
        if (parsed.get(1).isBefore(parsed.get(0)))
            return "공고 확인";
        if (today.isBefore(parsed.get(0)))
            return "접수예정";
        if (today.isAfter(parsed.get(1)))
            return "마감";
        return "접수중";
    }

    public static String safeUrl(String value) {
        try {
            var uri = java.net.URI.create(value);
            return ("https".equalsIgnoreCase(uri.getScheme()) || "http".equalsIgnoreCase(uri.getScheme()))
                    && uri.getHost() != null ? value : "";
        } catch (IllegalArgumentException ignored) {
            return "";
        }
    }

    public static String regionFromCodes(String codes) {
        if (codes.isBlank())
            return "지역 확인";
        List<String> regions = new ArrayList<>();
        for (String code : codes.split("[,\\s]+")) {
            if (code.length() < 2)
                continue;
            String name = switch (code.substring(0, 2)) {
                case "11" -> "서울";
                case "26" -> "부산";
                case "27" -> "대구";
                case "28" -> "인천";
                case "29" -> "광주";
                case "30" -> "대전";
                case "31" -> "울산";
                case "36" -> "세종";
                case "41" -> "경기";
                case "42", "51" -> "강원";
                case "43" -> "충북";
                case "44" -> "충남";
                case "45", "52" -> "전북";
                case "46" -> "전남";
                case "47" -> "경북";
                case "48" -> "경남";
                case "50" -> "제주";
                default -> "";
            };
            if (!name.isBlank() && !regions.contains(name))
                regions.add(name);
        }
        if (regions.size() >= 17)
            return "전국";
        return regions.isEmpty() ? "지역 확인" : String.join(", ", regions);
    }
}
