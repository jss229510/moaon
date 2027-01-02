package com.housing.domain.document.service;

import com.housing.domain.document.enums.DocumentType;
import java.util.Locale;
import java.util.Set;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.node.ObjectNode;

/** 모델이 선택한 위치를 서버의 확인본과 대조한다. 금액과 인용 문구는 확인본에서만 가져온다. */
final class DocumentRiskReport {
    private DocumentRiskReport() {}

    static ObjectNode build(ObjectMapper mapper, DocumentType type, JsonNode recognition, JsonNode result) {
        boolean lease = type == DocumentType.LEASE_CONTRACT;
        require(result.isObject() && result.path("partial").isBoolean());
        boolean partial = result.path("partial").asBoolean();
        require(!partial || lease);
        var report = mapper.createObjectNode().put("source", "OCR_AGENT").put("partial", partial)
                .put("documentTypeCode", type.name()).put("documentType", type.checklistName())
                .put("summary", string(result, "summary", 1500));
        var checks = report.putArray("checks");
        require(result.path("checks").isArray() && result.path("checks").size() <= 20);
        for (var check : result.path("checks")) {
            require(check.isString() && !check.asString().isBlank() && check.asString().length() <= 128);
            checks.add(check.asString());
        }
        var fields = recognition.path("fields");
        if (lease && !partial) terms(report, fields);
        if (!lease && recognition.path("observations").isArray())
            report.set("observations", recognition.path("observations"));
        var findings = report.putArray("findings");
        var warnings = report.putArray("warnings");
        var items = result.path("findings");
        require(items.isArray() && items.size() <= 20 && (!items.isEmpty() || !checks.isEmpty()));
        String prefix = switch (type) {
            case LEASE_CONTRACT -> "CONTRACT_";
            case REAL_ESTATE_REGISTER -> "REGISTRY_";
            case BUILDING_REGISTER -> "BUILDING_";
            default -> throw new IllegalArgumentException("Unsupported document");
        };
        for (var item : items) {
            String rule = string(item, "ruleId", 32);
            String topic = string(item, "topic", 128);
            String level = string(item, "level", 16);
            require(rule.startsWith(prefix) && Set.of("HIGH_RISK","CAUTION","UNKNOWN","NORMAL").contains(level));
            var finding = findings.addObject().put("ruleId", rule).put("topic", topic).put("level", level);
            var missing = finding.putArray("missing");
            require(item.path("missing").isArray() && item.path("missing").size() <= 20);
            for (var point : item.path("missing")) {
                require(point.isString() && point.asString().length() <= 128);
                missing.add(point.asString());
            }
            String evidence;
            if (lease) {
                String clauses = fields.path("specialClauses").asString("");
                int start = index(item, "start"), end = index(item, "end");
                require(start >= 0 && start < end && end <= clauses.codePointCount(0, clauses.length()));
                evidence = clauses.substring(clauses.offsetByCodePoints(0,start), clauses.offsetByCodePoints(0,end));
            } else {
                int page = index(item, "page"), line = index(item, "line");
                String observed = string(item, "observed", 40);
                require(page > 0 && line > 0);
                var observation = recognition.path("observations").valueStream()
                        .filter(o -> o.path("page").asInt() == page && o.path("line").asInt() == line)
                        .filter(o -> observed.equals(o.path("text").asString("")))
                        .findFirst().orElseThrow(IllegalArgumentException::new);
                finding.put("page", page).put("line", line);
                evidence = page + "쪽 " + line + "줄 · " + string(observation,"text",128);
            }
            finding.put("evidence", evidence);
            if ("CAUTION".equals(level) || "HIGH_RISK".equals(level)) {
                String message = topic + ("CAUTION".equals(level) ? " · 주의" : " · 높은 위험");
                var warning = warnings.addObject().put("message", message).put("evidence", evidence);
                if (lease && item.path("suggestion").isString()) {
                    String suggestion = string(item,"suggestion",128);
                    warning.put("suggestion", suggestion);
                    finding.put("suggestion", suggestion);
                }
            }
        }
        return report;
    }

    private static void terms(ObjectNode report, JsonNode fields) {
        Long rent = won(fields, "monthlyRentWon"), fee = won(fields, "maintenanceFeeWon");
        String start = fields.path("startDate").stringValue(null), end = fields.path("endDate").stringValue(null);
        report.put("leaseType",fields.path("leaseType").stringValue(null))
                .put("deposit",format(won(fields,"depositWon"))).put("monthlyRent",format(rent))
                .put("maintenanceFee",format(fee))
                .put("monthlyTotal",rent == null || fee == null ? null : format(Math.addExact(rent,fee)))
                .put("period",start == null || end == null ? null : start + " ~ " + end)
                .putNull("revision").putNull("revisionEvidence");
    }

    private static Long won(JsonNode fields, String key) {
        var n = fields.path(key);
        return n.isIntegralNumber() && n.canConvertToLong() && n.asLong() >= 0 ? n.asLong() : null;
    }

    private static String format(Long value) {
        return value == null ? null : String.format(Locale.KOREA,"%,d원",value);
    }

    private static int index(JsonNode node, String key) {
        var n = node.path(key);
        require(n.isIntegralNumber() && n.canConvertToInt());
        return n.asInt();
    }

    private static String string(JsonNode node, String key, int max) {
        String value = node.path(key).stringValue("");
        require(!value.isBlank() && value.length() <= max);
        return value;
    }

    private static void require(boolean valid) {
        if (!valid) throw new IllegalArgumentException("Invalid risk result");
    }
}
