package com.housing.domain.document.service;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.housing.domain.document.dto.DocumentClassificationDto;
import com.housing.domain.document.enums.DocumentType;
import com.housing.domain.document.enums.ChecklistItemType;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;
import tools.jackson.databind.ObjectMapper;

class DocumentClassificationServiceTest {
    private final ObjectMapper mapper = new ObjectMapper();
    private final DocumentClassificationService service = new DocumentClassificationService();

    @Test
    void routesVerifiedLeaseForDetailedAnalysisRegardlessOfFilename() {
        var input = mapper.readTree("""
                {"documentTypeCode":"LEASE_CONTRACT","documentName":"부동산 월세 계약서",
                 "classificationEvidence":["임대인 및 임차인 정보"," 보증금 및 차임 항목 ","임대차 기간","임대차 기간"],
                 "needsReview":false,"fileName":"IMG_001.jpg"}
                """).asObject();
        var result = service.classify(input);
        assertEquals(DocumentType.LEASE_CONTRACT, result.documentTypeCode());
        assertEquals("부동산 월세 계약서", result.documentName());
        assertEquals(List.of("임대인 및 임차인 정보", "보증금 및 차임 항목", "임대차 기간"),
                result.classificationEvidence());
        assertTrue(result.requiresDetailedAnalysis(ChecklistItemType.LEASE_AGREEMENT));
        assertFalse(result.needsReview());
        assertNull(result.reviewReason());

        input.put("fileName", "주민등록등본.pdf");
        assertEquals(result, service.classify(input));
    }

    @ParameterizedTest
    @CsvSource({
            "IDENTITY_DOCUMENT, 여권, 발급기관",
            "RESIDENT_REGISTRATION, 주민등록등본, 세대주와의 관계",
            "INCOME_CERTIFICATE, 소득금액증명원, 귀속연도",
            "BANK_ACCOUNT_COPY, 통장 사본, 예금주"
    })
    void acceptsOrdinaryDocumentsWithoutLeaseAnalysis(DocumentType type, String title, String label) {
        var input = mapper.createObjectNode().put("documentTypeCode", type.name())
                .put("documentName", title).put("fileName", "임대차계약서.jpg").put("needsReview", false);
        input.putArray("classificationEvidence").add(label);

        var result = service.classify(input);
        assertEquals(type, result.documentTypeCode());
        assertFalse(result.needsReview());
        assertFalse(result.requiresDetailedAnalysis(ChecklistItemType.LEASE_AGREEMENT));
    }

    @ParameterizedTest
    @ValueSource(strings = {"UNKNOWN", "INVALID", "", "임대차계약서"})
    void doesNotRecoverUnrecognizedCodesFromTitleOrFileName(String code) {
        var input = mapper.createObjectNode().put("documentTypeCode", code)
                .put("documentName", "임대차계약서").put("fileName", "임대차계약서.pdf").put("needsReview", false);
        input.putArray("classificationEvidence").add("임대차 기간");
        assertNeedsReview(service.classify(input));
    }

    @ParameterizedTest
    @ValueSource(strings = {"null", "[]", "[null]", "[42]", "[\" \"]", "\"임대인\"", "[\"세대주\"]"})
    void rejectsMissingMalformedOrMismatchedEvidence(String evidence) {
        var result = service.classify(mapper.readTree("""
                {"documentTypeCode":"LEASE_CONTRACT","documentName":"임대차계약서",
                 "classificationEvidence":%s,"needsReview":false}
                """.formatted(evidence)));
        assertNeedsReview(result);
    }

    @Test
    void doesNotEchoFreeTextOrAccountValuesInEvidence() {
        var result = service.classify(mapper.readTree("""
                {"documentTypeCode":"BANK_ACCOUNT_COPY","documentName":"통장사본",
                 "classificationEvidence":["예금주","계좌번호: 000-123-456"],"needsReview":false}
                """));
        assertNeedsReview(result);
        assertFalse(mapper.writeValueAsString(result).contains("000-123-456"));
    }

    @Test
    void requiresReviewForContradictoryTitle() {
        assertNeedsReview(service.classify(mapper.readTree("""
                {"documentTypeCode":"LEASE_CONTRACT","documentName":"주민등록표 등본",
                 "classificationEvidence":["임대인","임차인"],"needsReview":false}
                """)));
    }

    @Test
    void requiresDistinctEvidenceWhenTitleCannotCorroborateTheCode() {
        var input = mapper.createObjectNode().put("documentTypeCode", "LEASE_CONTRACT").put("needsReview", false);
        var labels = input.putArray("classificationEvidence").add("보증금");
        assertNeedsReview(service.classify(input));
        labels.add(" 보증금 ");
        assertNeedsReview(service.classify(input));
        labels.add("임대차 기간");
        assertTrue(service.classify(input).requiresDetailedAnalysis(ChecklistItemType.LEASE_AGREEMENT));
    }

    @Test
    void requiresExplicitClearanceAndEvidenceBeforeDetailedAnalysis() {
        var input = mapper.createObjectNode().put("documentTypeCode", "LEASE_CONTRACT");
        input.putArray("classificationEvidence").add("임대인").add("임차인");
        assertNeedsReview(service.classify(input));
        assertNeedsReview(service.classify(input.put("needsReview", true)));
        assertNeedsReview(service.classify(input.put("needsReview", "false")));
        input.put("needsReview", false);
        input.remove("classificationEvidence");
        assertNeedsReview(service.classify(input));
    }

    @Test
    void malformedResultsAreNotAccepted() {
        assertNeedsReview(service.classify(null));
        assertNeedsReview(service.classify(mapper.readTree("[]")));
        assertNeedsReview(service.classify(mapper.readTree("{}")));
    }

    private static void assertNeedsReview(DocumentClassificationDto result) {
        assertEquals(DocumentType.UNKNOWN, result.documentTypeCode());
        assertTrue(result.needsReview());
        assertFalse(result.requiresDetailedAnalysis(ChecklistItemType.LEASE_AGREEMENT));
        assertFalse(result.reviewReason().isBlank());
        assertTrue(result.classificationEvidence().isEmpty());
    }
}
