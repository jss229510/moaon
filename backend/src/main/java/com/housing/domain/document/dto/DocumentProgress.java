package com.housing.domain.document.dto;

import com.housing.domain.document.enums.ChecklistItemType;
import com.housing.domain.document.enums.ContractStage;
import com.housing.domain.document.enums.DocumentType;
import com.housing.domain.document.enums.ReviewStatus;
import static com.housing.domain.document.enums.ReviewStatus.*;

/** 한 파일의 판독 상태와 현재 사용 목적. 수동 준비 체크와 별개다. */
public record DocumentProgress(
        String itemId, ContractStage stage, ReviewStatus ocrStatus, ReviewStatus classificationStatus,
        DocumentType documentTypeCode, ReviewStatus analysisStatus, boolean detailedAnalysisAllowed
) {
    public static DocumentProgress of(String target, ReviewStatus ocr, DocumentClassificationDto result,
                                      ReviewStatus analysis) {
        var item = ChecklistItemType.fromTarget(target).orElse(null);
        boolean classified = ocr == COMPLETED && result != null && !result.needsReview();
        var type = classified ? result.documentTypeCode() : DocumentType.UNKNOWN;
        var classification = classified ? COMPLETED : (ocr == COMPLETED ? NEEDS_REVIEW : PENDING);
        boolean allowed = classified && item != null && item.accepts(target, type)
                && result.requiresDetailedAnalysis(item);
        return new DocumentProgress(item == null ? null : target, item == null ? null : item.stage(),
                ocr, classification, type, allowed ? analysis : null, allowed);
    }

    public boolean canAnalyzeLease() {
        return detailedAnalysisAllowed && stage == ContractStage.CONTRACT
                && ChecklistItemType.LEASE_AGREEMENT.legacyId().equals(itemId)
                && documentTypeCode == DocumentType.LEASE_CONTRACT
                && ocrStatus == COMPLETED && classificationStatus == COMPLETED;
    }
}
