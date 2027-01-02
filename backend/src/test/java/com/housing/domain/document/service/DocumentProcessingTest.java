package com.housing.domain.document.service;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.mock;

import com.housing.domain.document.dto.ChecklistPolicy;
import com.housing.domain.document.dto.DocumentClassificationDto;
import com.housing.domain.document.entity.DocumentReviewEntity;
import com.housing.domain.document.enums.*;
import com.housing.domain.document.repository.DocumentReviewRepository;
import java.util.List;
import java.util.Set;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.ObjectMapper;

class DocumentProcessingTest {
    private final ObjectMapper mapper = new ObjectMapper();
    private final DocumentFileService service = new DocumentFileService(null, mock(DocumentReviewRepository.class),
            null, null, mapper, new DocumentClassificationService(), null);
    private final DocumentReviewEntity file = new DocumentReviewEntity(1L, "lease.pdf", "a", "/a", "application/pdf", 100L);

    @Test
    void everyTargetHasFieldsAndEvidenceAndOnlyThreeAreEligible() {
        var eligible = Set.of("registry", "building", "2");
        for (var item : ChecklistItemType.values()) {
            var rule = ChecklistPolicy.of(item);
            assertFalse(rule.fields().isEmpty());
            assertTrue(rule.maskFields().contains("주민등록번호"));
            assertTrue(rule.ocrEnabled());
            assertEquals(eligible.contains(rule.itemId()), rule.detailedAnalysis());
            rule.targets().forEach((id, types) -> {
                assertEquals(item, ChecklistItemType.fromTarget(id).orElseThrow());
                for (var type : types) {
                    assertTrue(item.accepts(id, type));
                    var result = new DocumentClassificationDto(type, type.checklistName(),
                            List.of(rule.evidence().get(type).iterator().next()), false, null);
                    assertFalse(result.needsReview());
                    assertEquals(rule.detailedAnalysis(), result.requiresDetailedAnalysis(item));
                }
            });
        }
        assertFalse(ChecklistItemType.TAX_CLEARANCE.accepts("nationalTax", DocumentType.LOCAL_TAX_CERTIFICATE));
        assertFalse(ChecklistItemType.TAX_CLEARANCE.accepts("tax", DocumentType.NATIONAL_TAX_CERTIFICATE));
    }

    @Test
    void doesNotTrustFileNameOrClientOrUnverifiedResults() {
        var targets = mapper.createObjectNode().put("a", 2);
        var result = new DocumentClassificationDto(DocumentType.LEASE_CONTRACT, "임대차계약서", List.of("월세"), false, null);
        assertEquals(ReviewStatus.PENDING, service.progress(file, targets).ocrStatus());
        service.recordRecognition(file, ReviewStatus.COMPLETED, result);
        assertEquals(ReviewStatus.NEEDS_REVIEW, service.progress(file, targets).classificationStatus());
        assertFalse(service.progress(file, targets).detailedAnalysisAllowed());
        file.updateReview("COMPLETED", "과거 요약");
        assertFalse(service.progress(file, targets).canAnalyzeLease());
    }

    @Test
    void reusingLeaseForFixedDateDoesNotCarryOverAnalysis() {
        var targets = mapper.createObjectNode().put("a", 2);
        var lease = new DocumentClassificationDto(DocumentType.LEASE_CONTRACT, "주택임대차계약서", List.of("보증금"), false, null);
        service.recordRecognition(file, ReviewStatus.COMPLETED, lease);
        assertTrue(service.progress(file, targets).canAnalyzeLease());
        file.updateReview("COMPLETED",mapper.readTree(file.getRecognitionResult()).asObject().put("analysisStatus","COMPLETED").toString());
        assertEquals(ReviewStatus.COMPLETED, service.progress(file, targets).analysisStatus());
        for (var id : List.of("fixedDate", "balanceTransfer", "rentTransfer", "1", "registry", "invalid")) {
            var progress = service.progress(file, targets.put("a", id));
            assertFalse(progress.detailedAnalysisAllowed());
            assertNull(progress.analysisStatus());
            assertEquals(DocumentType.LEASE_CONTRACT, progress.documentTypeCode());
        }
        targets.putArray("a").add(2).add("fixedDate");
        assertTrue(service.progress(file, targets).canAnalyzeLease());
        assertEquals(ReviewStatus.COMPLETED, service.progress(file, targets).analysisStatus());
        targets.putArray("a").add(2).add("registry");
        assertFalse(service.progress(file, targets).canAnalyzeLease());
        service.recordRecognition(file, ReviewStatus.FAILED, lease);
        assertFalse(service.progress(file, targets.put("a", 2)).canAnalyzeLease());
    }
}
