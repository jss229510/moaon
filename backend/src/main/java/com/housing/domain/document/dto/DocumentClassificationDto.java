package com.housing.domain.document.dto;

import com.fasterxml.jackson.annotation.JsonCreator;
import com.housing.domain.document.enums.DocumentType;
import com.housing.domain.document.enums.ChecklistItemType;
import java.util.List;
import tools.jackson.databind.JsonNode;

/** 검증된 문서 분류 결과. documentName은 문서에 표시된 제목이며 업로드 파일명과 구분한다. */
public record DocumentClassificationDto(
        DocumentType documentTypeCode,
        String documentName,
        List<String> classificationEvidence,
        boolean needsReview,
        String reviewReason
) {
    public DocumentClassificationDto {
        var labels = classificationEvidence == null ? List.<String>of() : classificationEvidence.stream()
                .map(label -> label == null ? "" : label.strip())
                .distinct()
                .toList();
        if (!needsReview) {
            reviewReason = validationError(documentTypeCode, documentName, labels);
            needsReview = reviewReason != null;
        }
        if (needsReview) {
            documentTypeCode = DocumentType.UNKNOWN;
            documentName = null;
            classificationEvidence = List.of();
            if (reviewReason == null || reviewReason.isBlank()) reviewReason = "서류 종류를 직접 확인해 주세요.";
        } else {
            classificationEvidence = labels;
        }
    }

    /** 저장된 응답을 읽을 때도 잘못된 코드나 누락된 확인 여부를 자동 확정하지 않는다. */
    @JsonCreator(mode = JsonCreator.Mode.DELEGATING)
    public static DocumentClassificationDto fromJson(JsonNode result) {
        JsonNode review = result.path("needsReview");
        JsonNode evidence = result.path("classificationEvidence");
        return new DocumentClassificationDto(
                DocumentType.fromCode(result.path("documentTypeCode").stringValue(null)),
                result.path("documentName").stringValue(null),
                evidence.isArray() ? evidence.valueStream().map(node -> node.stringValue("")).toList() : List.of(),
                !review.isBoolean() || review.booleanValue(),
                result.path("reviewReason").stringValue(null));
    }

    private static String validationError(DocumentType type, String title, List<String> labels) {
        if (type == null || type == DocumentType.UNKNOWN) return "서류 종류를 확인할 수 없습니다.";
        DocumentType titleType = DocumentType.fromDocumentName(title);
        if (titleType != DocumentType.UNKNOWN && titleType != type) {
            return "문서 제목과 분류 결과가 일치하지 않습니다.";
        }
        if (labels.isEmpty()) return "서류 종류를 확인할 근거가 부족합니다.";
        if (!labels.stream().allMatch(type::acceptsEvidence)) {
            return "서류 종류와 판별 근거를 확인해 주세요.";
        }
        if (titleType == DocumentType.UNKNOWN && labels.size() < 2) {
            return "문서 제목이 불분명하고 서류 종류를 확인할 근거가 부족합니다.";
        }
        return null;
    }

    public boolean requiresDetailedAnalysis(ChecklistItemType item) {
        return !needsReview && item != null && item.allowsDetailedAnalysis()
                && item.acceptedTypes().contains(documentTypeCode);
    }
}
