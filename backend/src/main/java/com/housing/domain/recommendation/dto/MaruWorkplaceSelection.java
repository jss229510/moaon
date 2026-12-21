package com.housing.domain.recommendation.dto;

import jakarta.validation.constraints.DecimalMax;
import jakarta.validation.constraints.DecimalMin;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.math.BigDecimal;

/** Carries a map selection using the existing COMMUTE field names and bounds. */
public record MaruWorkplaceSelection(
        @NotBlank @Size(max = 100) String workplaceName,
        @NotNull @DecimalMin("-90") @DecimalMax("90") BigDecimal workplaceLatitude,
        @NotNull @DecimalMin("-180") @DecimalMax("180") BigDecimal workplaceLongitude,
        @Pattern(regexp = "ALL|[0-9]{2}|[0-9]{5}|[0-9]{10}") String searchAreaCode
) {
}
