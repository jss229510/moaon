package com.housing.domain.document.dto;

import java.util.List;

/** 관리비에 포함된 항목과 별도 고정비, 사용량에 따른 변동비를 구분한다. 미확정 합계는 null이다. */
public record MonthlyCostDto(
        Long maintenanceFeeWon,
        List<String> includedInMaintenance,
        List<FixedCost> additionalFixedCosts,
        List<String> variableCosts,
        Long totalMonthlyCostWon,
        Long totalAnnualCostWon
) {
    public MonthlyCostDto {
        if (includedInMaintenance != null) includedInMaintenance = List.copyOf(includedInMaintenance);
        if (additionalFixedCosts != null) additionalFixedCosts = List.copyOf(additionalFixedCosts);
        if (variableCosts != null) variableCosts = List.copyOf(variableCosts);
    }

    /** 월 고정비 항목이 확인됐으나 금액을 읽을 수 없으면 amountWon은 null이다. */
    public record FixedCost(String name, Long amountWon) {}
}
