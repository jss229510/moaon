package com.housing.domain.document.dto;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.housing.domain.document.enums.DocumentType;
import com.housing.domain.document.enums.ChecklistItemType;
import java.util.ArrayList;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import tools.jackson.databind.ObjectMapper;

class DocumentAnalysisResponseTest {
    private final ObjectMapper mapper = new ObjectMapper();

    @Test
    void missingCodeAndEvidenceAreSafeWhenConstructedInJava() {
        var classification = new DocumentClassificationDto(null, "임대차계약서", null, false, null);
        assertEquals(DocumentType.UNKNOWN, classification.documentTypeCode());
        assertTrue(classification.needsReview());
        assertFalse(classification.requiresDetailedAnalysis(ChecklistItemType.LEASE_AGREEMENT));
        assertFalse(classification.reviewReason().isBlank());
        assertEquals(classification, mapper.readValue(mapper.writeValueAsString(classification),
                DocumentClassificationDto.class));
    }

    @ParameterizedTest
    @ValueSource(strings = {
            "{\"documentTypeCode\":\"UNKNOWN\",\"needsReview\":true}",
            "{\"classificationEvidence\":[],\"needsReview\":false}",
            "{\"documentTypeCode\":\"INVALID\",\"classificationEvidence\":[],\"needsReview\":false}",
            "{\"documentTypeCode\":\"LEASE_CONTRACT\",\"classificationEvidence\":[],\"needsReview\":false}",
            "{\"documentTypeCode\":\"LEASE_CONTRACT\",\"classificationEvidence\":[null],\"needsReview\":false}",
            "{\"documentTypeCode\":\"LEASE_CONTRACT\",\"classificationEvidence\":[\"임대인\",\"임차인\"]}",
            "{\"documentTypeCode\":\"LEASE_CONTRACT\",\"classificationEvidence\":[\"미확인 원문\"],\"needsReview\":false}"
    })
    void readingIncompleteClassificationRequiresReview(String classification) {
        String json = """
                {"documentType":"임대차계약서","classification":%s}
                """.formatted(classification);
        var response = mapper.readValue(json, DocumentAnalysisResponse.class);

        assertNull(response.documentType());
        assertEquals(DocumentType.UNKNOWN, response.classification().documentTypeCode());
        assertTrue(response.classification().needsReview());
        assertFalse(response.classification().requiresDetailedAnalysis(ChecklistItemType.LEASE_AGREEMENT));
        assertTrue(response.classification().classificationEvidence().isEmpty());
    }

    @Test
    void usesChecklistNameWhileKeepingOriginalDocumentTitle() {
        var classification = new DocumentClassificationDto(DocumentType.LEASE_CONTRACT,
                "부동산 월세 계약서", List.of("임대인", "임차인"), false, null);
        var response = new DocumentAnalysisResponse(null, null, null, null, List.of(),
                null, null, null, classification);

        String json = mapper.writeValueAsString(response);
        var tree = mapper.readTree(json);
        assertEquals("임대차계약서", tree.path("documentType").asString());
        assertEquals("LEASE_CONTRACT", tree.at("/classification/documentTypeCode").asString());
        assertEquals("부동산 월세 계약서", tree.at("/classification/documentName").asString());
        assertEquals(response, mapper.readValue(json, DocumentAnalysisResponse.class));
    }

    @Test
    void preventsUnconfirmedTitlesFromCompletingTheChecklist() {
        var classification = new DocumentClassificationDto(DocumentType.UNKNOWN, null,
                List.of(), true, "서류 종류 확인 필요");
        var response = new DocumentAnalysisResponse("임대차계약서", null, null, null, List.of(),
                null, null, null, classification);

        var tree = mapper.readTree(mapper.writeValueAsString(response));
        assertTrue(tree.path("documentType").isNull());
        assertTrue(tree.at("/classification/needsReview").asBoolean());
    }

    @Test
    void preservesExistingContractFieldsAndWarningEvidence() {
        String json = """
                {
                  "documentType":"주택임대차계약서", "deposit":"1,000만 원",
                  "monthlyRent":"월 50만 원", "period":"2년",
                  "warnings":[{"message":"항목 확인", "evidence":"관리비 별도"}]
                }
                """;
        var response = mapper.readValue(json, DocumentAnalysisResponse.class);

        assertEquals("월 50만 원", response.monthlyRent());
        assertEquals("관리비 별도", response.warnings().get(0).evidence());
        assertEquals(mapper.readTree(json), mapper.readTree(mapper.writeValueAsString(response)));
    }

    @Test
    void preservesNullFieldsWithoutAddingContractDetailsToOrdinaryDocuments() {
        String json = """
                {"documentType":"주민등록등본","deposit":null,"monthlyRent":null,"period":null,"warnings":[]}
                """;
        var response = mapper.readValue(json, DocumentAnalysisResponse.class);

        assertNull(response.contractInfo());
        assertNull(response.monthlyCost());
        assertNull(response.specialClauses());
        assertEquals(mapper.readTree(json), mapper.readTree(mapper.writeValueAsString(response)));
    }

    @Test
    void roundTripsCostsAndClauseReviewAlongsideOriginalText() {
        var response = new DocumentAnalysisResponse(
                "임대차계약서", "30억 원", "50만 원", "2년", List.of(),
                new ContractInfoDto("월세", 3_000_000_000L, 500_000L),
                new MonthlyCostDto(70_000L, List.of("인터넷"),
                        List.of(new MonthlyCostDto.FixedCost("주차비", 30_000L)),
                        List.of("전기료"), 600_000L, 7_200_000L),
                List.of(new SpecialClauseDto("청소비 별도", "REVIEW", "금액 미기재",
                        List.of("청소비 액수 확인"), "청소비는 별도 합의한 금액으로 한다.")));

        String json = mapper.writeValueAsString(response);
        var tree = mapper.readTree(json);
        assertEquals("30억 원", tree.path("deposit").asString());
        assertEquals(3_000_000_000L, tree.path("contractInfo").path("depositWon").asLong());
        assertEquals(600_000L, tree.path("monthlyCost").path("totalMonthlyCostWon").asLong());
        assertEquals(response, mapper.readValue(json, DocumentAnalysisResponse.class));
    }

    @Test
    void distinguishesUnknownAmountsFromZeroAndEmptyReviewFromMissingReview() {
        var response = new DocumentAnalysisResponse(
                "주택임대차계약서", null, "0원", null, List.of(),
                new ContractInfoDto("전세", null, 0L),
                new MonthlyCostDto(null, null, List.of(new MonthlyCostDto.FixedCost("주차비", null)),
                        List.of(), null, null), List.of());
        var tree = mapper.readTree(mapper.writeValueAsString(response));

        assertTrue(tree.path("contractInfo").path("depositWon").isNull());
        assertTrue(tree.path("contractInfo").path("monthlyRentWon").isIntegralNumber());
        assertEquals(0L, tree.path("contractInfo").path("monthlyRentWon").asLong());
        assertTrue(tree.at("/monthlyCost/additionalFixedCosts/0/amountWon").isNull());
        assertTrue(tree.path("monthlyCost").path("totalMonthlyCostWon").isNull());
        assertTrue(tree.path("specialClauses").isArray());
        assertTrue(tree.path("specialClauses").isEmpty());
    }

    @Test
    void doesNotRetainMutableInputLists() {
        var items = new ArrayList<>(List.of("인터넷"));
        var cost = new MonthlyCostDto(null, items, List.of(), List.of(), null, null);
        items.clear();
        assertEquals(List.of("인터넷"), cost.includedInMaintenance());
    }
}
