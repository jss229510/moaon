package com.housing.domain.document.dto;

/** 계약 조건을 원 단위로 정리한 값. 읽을 수 없는 금액은 null, 명시된 무상 금액은 0이다. */
public record ContractInfoDto(
        String leaseType,
        Long depositWon,
        Long monthlyRentWon
) {}
