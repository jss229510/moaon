package com.housing.domain.document.service;

import java.util.List;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.ObjectMapper;
import static org.junit.jupiter.api.Assertions.*;

class ContractReviewScopeTest {
    @Test
    void excludedMonthlyCostsAreNotRevealedByTotalsOrSuggestions() {
        var result = new ObjectMapper().createObjectNode().put("maintenanceFee","5만원")
                .put("monthlyTotal","60만원").put("monthlyRent","55만원");
        result.putArray("warnings").addObject().put("suggestion","관리비 내역 확인");
        result.putArray("checks").add("관리비 점검");
        result.putArray("findings").addObject().put("topic","관리비");
        ContractAnalysisService.omitExcludedTopics(result,List.of("관리비"));
        assertTrue(result.path("maintenanceFee").isNull());
        assertFalse(result.has("monthlyTotal"));
        assertEquals("55만원",result.path("monthlyRent").asString());
        for (String key : List.of("warnings","checks","findings")) assertTrue(result.path(key).isEmpty());
    }

    @Test
    void excludeDepositAndKeepRepairEvidence() {
        var result = new ObjectMapper().createObjectNode().put("deposit", "1000만원");
        result.put("revision", "반영 추정").put("revisionEvidence", "보증금은 반환한다");
        var warnings = result.putArray("warnings");
        warnings.addObject().put("message", "보증금 확인").put("evidence", "보증금 반환");
        warnings.addObject().put("message", "수리비 확인").put("evidence", "수리비 분담");
        ContractAnalysisService.omitExcludedTopics(result, List.of("보증금"));
        assertTrue(result.path("deposit").isNull());
        assertFalse(result.has("revisionEvidence"));
        assertFalse(result.has("revision"));
        assertEquals("보증금", result.path("excludedFields").get(0).asString());
        assertEquals(1, warnings.size());
        assertEquals("수리비 확인", warnings.get(0).path("message").asString());
    }
}
