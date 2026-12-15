package com.housing.domain.document.dto;

import com.fasterxml.jackson.annotation.JsonInclude;
import java.util.List;

/**
 * 기존 서류 화면이 사용하는 상위 다섯 필드는 그대로 유지한다.
 * 확장 항목은 분석 결과가 있을 때만 전송한다. 특약 미분석(null)과 검토 후 특약 없음([])을 구분한다.
 */
public record DocumentAnalysisResponse(
        String documentType,
        String deposit,
        String monthlyRent,
        String period,
        List<WarningDto> warnings,
        @JsonInclude(JsonInclude.Include.NON_NULL) ContractInfoDto contractInfo,
        @JsonInclude(JsonInclude.Include.NON_NULL) MonthlyCostDto monthlyCost,
        @JsonInclude(JsonInclude.Include.NON_NULL) List<SpecialClauseDto> specialClauses,
        @JsonInclude(JsonInclude.Include.NON_NULL) DocumentClassificationDto classification
) {
    public DocumentAnalysisResponse(String documentType, String deposit, String monthlyRent, String period,
                                    List<WarningDto> warnings, ContractInfoDto contractInfo,
                                    MonthlyCostDto monthlyCost, List<SpecialClauseDto> specialClauses) {
        this(documentType, deposit, monthlyRent, period, warnings, contractInfo, monthlyCost, specialClauses, null);
    }

    public DocumentAnalysisResponse {
        // 기존 화면은 documentType만으로 체크리스트를 완료하므로 미확정 서류명은 전달하지 않는다.
        if (classification != null) {
            documentType = classification.needsReview() ? null : classification.documentTypeCode().checklistName();
        }
        warnings = warnings == null ? List.of() : List.copyOf(warnings);
        if (specialClauses != null) specialClauses = List.copyOf(specialClauses);
    }
}
