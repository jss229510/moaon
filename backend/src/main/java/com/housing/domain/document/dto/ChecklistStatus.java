package com.housing.domain.document.dto;

import com.housing.domain.document.enums.ChecklistItemType;
import com.housing.domain.document.enums.DocumentType;
import com.housing.domain.document.enums.ReviewStatus;
import java.util.*;
import tools.jackson.databind.JsonNode;

/** 준비 상태는 저장하지 않고, 본인 서류의 판독 결과와 직접 체크로 계산한다. */
public record ChecklistStatus(Map<String, State> items, Map<String, State> taxParts) {
    public enum State { VERIFIED, MANUAL, NEEDS_REVIEW, EMPTY }

    public static ChecklistStatus of(JsonNode documents, Map<String, DocumentProgress> files) {
        var checks = documents.path("_checks");
        var linked = new HashSet<String>();
        var verified = new HashSet<String>();
        files.forEach((fileId, progress) -> {
            var target = documents.path("_fileTypes").path(fileId);
            if (target.isMissingNode()) {
                var legacy = documents.path("_verifiedFiles").path(fileId);
                if (legacy.isIntegralNumber() && legacy.asString().matches("[0-4]")) target = legacy;
            }
            for (var value : target.isArray() ? target.valueStream().toList() : List.of(target)) {
                if (!value.isString() && !value.isIntegralNumber()) continue;
                String id = value.asString();
                var item = ChecklistItemType.fromTarget(id).orElse(null);
                if (item == null) continue;
                linked.add(id);
                if (target.isArray() && !validSharing(target)) continue;
                if (progress.ocrStatus() == ReviewStatus.COMPLETED && progress.classificationStatus() == ReviewStatus.COMPLETED
                        && item != ChecklistItemType.FIXED_DATE_CHECK && item.accepts(id, progress.documentTypeCode()))
                    verified.add(id);
            }
        });
        var items = new LinkedHashMap<String, State>();
        var parts = new LinkedHashMap<String, State>();
        for (var item : ChecklistItemType.values()) {
            if (item == ChecklistItemType.TAX_CLEARANCE) {
                for (String id : List.of("nationalTax", "localTax")) {
                    var check = checks.path("tax").isBoolean() ? checks.path("tax") : checks.path(id);
                    parts.put(id, state(id, check, linked, verified));
                }
                boolean ready = parts.values().stream().allMatch(s -> s == State.VERIFIED || s == State.MANUAL);
                items.put("tax", ready ? (parts.containsValue(State.MANUAL) ? State.MANUAL : State.VERIFIED)
                        : linked.contains("tax") || parts.values().stream().anyMatch(s -> s != State.EMPTY)
                        ? State.NEEDS_REVIEW : State.EMPTY);
            } else {
                String id = item.legacyId();
                items.put(id, state(id, checks.path(id), linked, verified));
            }
        }
        return new ChecklistStatus(items, parts);
    }

    private static State state(String id, JsonNode check, Set<String> linked, Set<String> verified) {
        if (verified.contains(id)) return State.VERIFIED;
        if (check.isBoolean() && check.booleanValue()) return State.MANUAL;
        return linked.contains(id) ? State.NEEDS_REVIEW : State.EMPTY;
    }

    public static boolean validSharing(JsonNode targets) {
        return targets.isArray() && targets.size() == 2 && ChecklistItemType.fromTarget(targets.path(0).asString(""))
                .map(item -> item.shareTargets().contains(targets.path(1).asString(""))).orElse(false);
    }

    /** 신분증과 이체확인증처럼 목적을 추정할 수 없는 서류는 사용자가 연결한다. */
    public static String defaultTarget(DocumentType type) {
        if (type == DocumentType.LEASE_CONTRACT) return "2";
        if (type == DocumentType.NATIONAL_TAX_CERTIFICATE) return "nationalTax";
        if (type == DocumentType.LOCAL_TAX_CERTIFICATE) return "localTax";
        var candidates = Arrays.stream(ChecklistItemType.values())
                .filter(item -> item.acceptedTypes().contains(type)).toList();
        return candidates.size() == 1 ? candidates.get(0).legacyId() : null;
    }
}
