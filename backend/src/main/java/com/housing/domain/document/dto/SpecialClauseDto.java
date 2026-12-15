package com.housing.domain.document.dto;

import java.util.List;

/** 특약 원문과 검토 의견. 수정 제안이 없는 경우 suggestedRevision은 null이다. */
public record SpecialClauseDto(
        String original,
        String riskLevel,
        String reason,
        List<String> checkPoints,
        String suggestedRevision
) {
    public SpecialClauseDto {
        if (checkPoints != null) checkPoints = List.copyOf(checkPoints);
    }
}
