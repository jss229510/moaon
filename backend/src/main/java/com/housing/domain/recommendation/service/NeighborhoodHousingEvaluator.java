/*
 * 사용자가 입력한 주택 필수 조건을 한 개의 매물 정보와 비교합니다.
 * 동네 시세는 참고 정보이므로 개별 매물의 비용이나 방 구조를 확인하는 데 사용하지 않습니다.
 * 확인된 조건 위반과 아직 자료가 없는 조건을 구분해 화면에 보여줄 근거를 반환합니다.
 */
package com.housing.domain.recommendation.service;

import com.housing.domain.recommendation.dto.NeighborhoodRecommendationRequest.BuildingType;
import com.housing.domain.recommendation.dto.NeighborhoodRecommendationRequest.HousingConditions;
import com.housing.domain.recommendation.dto.NeighborhoodRecommendationRequest.LeaseType;
import com.housing.domain.recommendation.dto.NeighborhoodRecommendationRequest.RoomType;
import com.housing.domain.recommendation.dto.NeighborhoodRecommendationResponse.CandidateStatus;
import com.housing.domain.recommendation.dto.NeighborhoodRecommendationResponse.ConditionCheck;

import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.List;

import static com.housing.domain.recommendation.dto.NeighborhoodRecommendationResponse.CandidateStatus.MATCHED;
import static com.housing.domain.recommendation.dto.NeighborhoodRecommendationResponse.CandidateStatus.NEEDS_REVIEW;
import static com.housing.domain.recommendation.dto.NeighborhoodRecommendationResponse.CandidateStatus.NOT_MATCHED;

final class NeighborhoodHousingEvaluator {

    private NeighborhoodHousingEvaluator() {
    }

    static Evaluation evaluate(HousingConditions conditions, ListingFacts listing) {
        if (listing == null) {
            return new Evaluation(NEEDS_REVIEW, List.of(
                    new ConditionCheck("HOUSING_LISTING", NEEDS_REVIEW,
                            "개별 매물 정보에서 주택 조건을 확인해야 해요.")
            ));
        }

        List<ConditionCheck> checks = new ArrayList<>();
        checkType(checks, "LEASE_TYPE", "계약 유형", conditions.leaseType(), listing.leaseType());
        checkType(checks, "BUILDING_TYPE", "건물 유형", conditions.buildingType(), listing.buildingType());
        checkType(checks, "ROOM_TYPE", "방 구조", conditions.roomType(), listing.roomType());

        BigDecimal minimumArea = conditions.minAreaSquareMeters();
        if (minimumArea != null) {
            BigDecimal area = listing.areaSquareMeters();
            if (area == null || area.signum() <= 0) {
                checks.add(new ConditionCheck("MIN_AREA", NEEDS_REVIEW, "매물의 전용면적을 확인해야 해요."));
            } else {
                checks.add(new ConditionCheck("MIN_AREA", area.compareTo(minimumArea) >= 0 ? MATCHED : NOT_MATCHED,
                        "전용면적 " + area.toPlainString() + "㎡ / 최소 " + minimumArea.toPlainString() + "㎡"));
            }
        }

        Long rent = listing.monthlyRentWon();
        // 계약 유형이 전세로 확인되고 월세 항목이 비어 있으면 월세는 0원입니다.
        if (rent == null && listing.leaseType() == LeaseType.JEONSE) {
            rent = 0L;
        }
        checkMaximum(checks, "DEPOSIT", "보증금", conditions.maxDepositWon(), listing.depositWon());
        checkMaximum(checks, "MONTHLY_RENT", "월세", conditions.maxMonthlyRentWon(), rent);
        checkMaximum(checks, "MANAGEMENT_FEE", "관리비", conditions.maxManagementFeeWon(), listing.managementFeeWon());
        checkMonthlyCost(checks, conditions.maxMonthlyCostWon(), rent, listing.managementFeeWon());

        CandidateStatus status = MATCHED;
        for (ConditionCheck check : checks) {
            if (check.status() == NOT_MATCHED) {
                status = NOT_MATCHED;
                break;
            }
            if (check.status() == NEEDS_REVIEW) {
                status = NEEDS_REVIEW;
            }
        }
        return new Evaluation(status, List.copyOf(checks));
    }

    private static <T extends Enum<T>> void checkType(List<ConditionCheck> checks, String key, String label,
                                                       T required, T actual) {
        if (required == null) {
            return;
        }
        if (actual == null) {
            checks.add(new ConditionCheck(key, NEEDS_REVIEW, label + " 정보를 확인해야 해요."));
        } else if (actual == required) {
            checks.add(new ConditionCheck(key, MATCHED, "희망 " + label + "과 일치해요."));
        } else {
            checks.add(new ConditionCheck(key, NOT_MATCHED, "희망 " + label + "과 달라요."));
        }
    }

    private static void checkMaximum(List<ConditionCheck> checks, String key, String label, Long limit, Long actual) {
        if (limit == null) {
            return;
        }
        if (actual == null || actual < 0) {
            checks.add(new ConditionCheck(key, NEEDS_REVIEW, label + " 정보를 확인해야 해요."));
        } else {
            checks.add(new ConditionCheck(key, actual <= limit ? MATCHED : NOT_MATCHED,
                    label + " " + actual + "원 / 상한 " + limit + "원"));
        }
    }

    private static void checkMonthlyCost(List<ConditionCheck> checks, Long limit, Long rent, Long managementFee) {
        if (limit == null) {
            return;
        }

        boolean hasRent = rent != null && rent >= 0;
        boolean hasManagementFee = managementFee != null && managementFee >= 0;
        BigDecimal knownCost = BigDecimal.valueOf(hasRent ? rent : 0L)
                .add(BigDecimal.valueOf(hasManagementFee ? managementFee : 0L));
        boolean overLimit = knownCost.compareTo(BigDecimal.valueOf(limit)) > 0;
        boolean complete = hasRent && hasManagementFee;

        // 한 항목만 확인됐어도 그 금액이 상한을 넘으면 월 지출 조건을 충족할 수 없습니다.
        if (overLimit || complete) {
            String label = complete ? "월세와 관리비 합계 " : "확인된 월 지출만 ";
            checks.add(new ConditionCheck("MONTHLY_COST", overLimit ? NOT_MATCHED : MATCHED,
                    label + knownCost.toPlainString() + "원 / 상한 " + limit + "원"));
        } else {
            checks.add(new ConditionCheck("MONTHLY_COST", NEEDS_REVIEW, "월세와 관리비를 모두 확인해야 해요."));
        }
    }

    record ListingFacts(LeaseType leaseType, BuildingType buildingType, RoomType roomType,
                        BigDecimal areaSquareMeters, Long depositWon, Long monthlyRentWon, Long managementFeeWon) {
    }

    record Evaluation(CandidateStatus status, List<ConditionCheck> checks) {
    }
}
