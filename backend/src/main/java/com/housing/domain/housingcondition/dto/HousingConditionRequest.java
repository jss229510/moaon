/** 주거 조건 요청 데이터를 전달합니다. */
package com.housing.domain.housingcondition.dto;

import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.PositiveOrZero;
import jakarta.validation.constraints.Size;

public record HousingConditionRequest(
        @Size(max = 30) String householdType,
        @Size(max = 100) String desiredArea,
        @Size(max = 100) String workLocation,
        @PositiveOrZero Long depositBudget,
        @PositiveOrZero Long monthlyRentBudget,
        @PositiveOrZero Integer maxCommuteMinutes,
        @Size(max = 30) String housingType,
        @Size(max = 500) String priorityConditions,
        @Pattern(regexp = "MONTHLY|JEONSE") String dealType
) {
}
