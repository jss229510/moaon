/*
 * 백엔드가 계산한 동네 추천 결과를 마루 화면으로 전달하는 응답 DTO입니다.
 * COMMUTE는 1차 통근 후보를, FINAL은 주택 조건과 생활환경 선호를 반영한 최종 추천 결과를 담습니다.
 * 후보의 상태, 확정·참고 순위, 판단 근거와 자료 출처를 전달합니다. 순위 계산은 추천 서비스에서 처리합니다.
 */
package com.housing.domain.recommendation.dto;

import com.housing.domain.recommendation.dto.NeighborhoodRecommendationRequest.Preference;
import com.housing.domain.recommendation.dto.NeighborhoodRecommendationRequest.Stage;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.YearMonth;
import java.util.List;
import java.util.Map;

/** 요청한 단계에서 검토한 동네 후보를 반환합니다. */
public record NeighborhoodRecommendationResponse(
        Stage stage,
        List<Candidate> candidates,
        // 각 순위 그룹에서 공통 데이터가 없어 점수 계산에서 제외된 지표입니다.
        List<String> excludedConfirmedCriteria,
        List<String> excludedReferenceCriteria,
        Map<String, Map<Preference, WalkingEvidence>> walkingEvidenceByRegion
) {
    public NeighborhoodRecommendationResponse(Stage stage, List<Candidate> candidates,
            List<String> excludedConfirmedCriteria, List<String> excludedReferenceCriteria) {
        this(stage, candidates, excludedConfirmedCriteria, excludedReferenceCriteria, Map.of());
    }

    public record WalkingEvidence(int sampleCount, int measuredCount, boolean quotaExceeded, boolean budgetExhausted) {}
    /** 확정 순위와 참고 순위는 각 목록 안에서 따로 계산한 결과입니다. */
    public record Candidate(
            String regionCode, String name, BigDecimal latitude, BigDecimal longitude,
            CandidateStatus status, Integer rank, Integer totalScore,
            Integer referenceRank, Integer referenceScore,
            CommuteSummary commute, HousingEstimate housing,
            List<ConditionCheck> conditionChecks, List<ScoreReason> scoreReasons,
            List<FacilityEvidence> facilities,
            // Null means the reference metric is unverified for this candidate.
            MajorRoadProximity majorRoadProximity,
            // 밤길 확인용 방범 시설 참고값입니다. 순위 점수에는 쓰지 않습니다.
            NightWalkReference nightWalk
    ) {
        public Candidate(String regionCode, String name, BigDecimal latitude, BigDecimal longitude,
                         CandidateStatus status, Integer rank, Integer totalScore,
                         Integer referenceRank, Integer referenceScore,
                         CommuteSummary commute, HousingEstimate housing,
                         List<ConditionCheck> conditionChecks, List<ScoreReason> scoreReasons,
                         List<FacilityEvidence> facilities, MajorRoadProximity majorRoadProximity) {
            this(regionCode, name, latitude, longitude, status, rank, totalScore, referenceRank, referenceScore,
                    commute, housing, conditionChecks, scoreReasons, facilities, majorRoadProximity, null);
        }

        public Candidate(String regionCode, String name, BigDecimal latitude, BigDecimal longitude,
                         CandidateStatus status, Integer rank, Integer totalScore,
                         Integer referenceRank, Integer referenceScore,
                         CommuteSummary commute, HousingEstimate housing,
                         List<ConditionCheck> conditionChecks, List<ScoreReason> scoreReasons,
                         List<FacilityEvidence> facilities) {
            this(regionCode, name, latitude, longitude, status, rank, totalScore, referenceRank, referenceScore,
                    commute, housing, conditionChecks, scoreReasons, facilities, null);
        }

        public Candidate(String regionCode, String name, BigDecimal latitude, BigDecimal longitude,
                         CandidateStatus status, Integer rank, Integer totalScore,
                         Integer referenceRank, Integer referenceScore,
                         CommuteSummary commute, HousingEstimate housing,
                         List<ConditionCheck> conditionChecks, List<ScoreReason> scoreReasons) {
            this(regionCode, name, latitude, longitude, status, rank, totalScore, referenceRank, referenceScore,
                    commute, housing, conditionChecks, scoreReasons, List.of());
        }
    }

    /** 화면이 통근 조회 전에도 같은 후보 위치를 그릴 수 있도록 후보 동네와 근무지 좌표를 전달합니다. */
    public record CandidateCatalog(CandidateLocation workplace, List<CandidateLocation> neighborhoods) {
    }

    public record CandidateLocation(String regionCode, String name, BigDecimal latitude, BigDecimal longitude) {
    }

    /** Reference data for quiet-at-night preferences, based on a 100-meter straight-line distance. */
    public record MajorRoadProximity(int residentialBuildingsWithin100Meters, int totalResidentialBuildings) {
        public MajorRoadProximity {
            if (totalResidentialBuildings <= 0 || residentialBuildingsWithin100Meters < 0
                    || residentialBuildingsWithin100Meters > totalResidentialBuildings) {
                throw new IllegalArgumentException("Invalid residential building counts for major road proximity");
            }
        }

        public BigDecimal getPercentage() {
            return BigDecimal.valueOf(residentialBuildingsWithin100Meters)
                    .movePointRight(2)
                    .divide(BigDecimal.valueOf(totalResidentialBuildings), 2, RoundingMode.HALF_UP);
        }
    }

    /**
     * 밤길 확인용 방범 시설 참고값입니다. 생활환경 선호와 별개라 순위 점수에는 쓰지 않습니다.
     * 동네 대표 지점 반경 radiusMeters 안의 위치 수이고, 주변 1km 안에 해당 자료가 없으면 null입니다.
     */
    public record NightWalkReference(int radiusMeters, Integer securityLightLocations,
                                     Integer crimePreventionCctvSites, Integer multiPurposeCctvSites,
                                     String securityLightSource, String cctvSource,
                                     // 생활방범과 다목적을 합친 CCTV 위치 수(같은 좌표는 한 곳). 지자체마다 분류가 달라 주 지표로 씁니다.
                                     Integer cctvSites) {
    }

    /** A verified place can be displayed even when its walking route is unavailable. */
    public record FacilityEvidence(
            Preference preference, String name, BigDecimal latitude, BigDecimal longitude,
            Integer walkingMinutes, boolean includedInScore
    ) {
    }

    /** 편도 소요시간(분), 직선거리(미터), 환승 횟수를 구분해 전달합니다. */
    public record CommuteSummary(
            Integer minutes, Integer straightLineDistanceMeters, Integer transfers,
            DataSource source, CommuteLookupStatus lookupStatus
    ) {
    }

    public enum CommuteLookupStatus {
        AVAILABLE, NO_ROUTE, QUOTA_EXCEEDED, UNAVAILABLE
    }

    /** 비교용 보증금·월세 중앙값(원)과 시세 집계에 사용한 거래 건수를 전달합니다. */
    /**
     * firstTransactionMonth~transactionMonth 기간의 실거래 중앙값입니다.
     * 표본이 기준보다 적으면 중앙값은 null이고 transactionCount만 전달합니다.
     */
    public record HousingEstimate(
            Long medianDepositWon, Long medianMonthlyRentWon, int transactionCount,
            DataSource source, YearMonth transactionMonth, YearMonth firstTransactionMonth,
            // 동네 거래가 부족할 때 함께 보여 주는 같은 시·군·구 전체 시세입니다. 예산 판단에는 쓰지 않습니다.
            DistrictRentReference districtReference
    ) {
        public HousingEstimate(Long medianDepositWon, Long medianMonthlyRentWon, int transactionCount,
                               DataSource source, YearMonth transactionMonth, YearMonth firstTransactionMonth) {
            this(medianDepositWon, medianMonthlyRentWon, transactionCount, source, transactionMonth,
                    firstTransactionMonth, null);
        }

        public HousingEstimate(Long medianDepositWon, Long medianMonthlyRentWon, int transactionCount, DataSource source) {
            this(medianDepositWon, medianMonthlyRentWon, transactionCount, source, null, null);
        }

        public HousingEstimate(Long medianDepositWon, Long medianMonthlyRentWon, int transactionCount,
                               DataSource source, YearMonth transactionMonth) {
            this(medianDepositWon, medianMonthlyRentWon, transactionCount, source, transactionMonth, transactionMonth);
        }
    }

    /** 같은 시·군·구 전체 실거래 중앙값입니다. 표본이 적으면 중앙값은 null이고 건수만 전달합니다. */
    public record DistrictRentReference(String districtName, Long medianDepositWon, Long medianMonthlyRentWon,
                                        int transactionCount) {
    }

    /** 개별 조건의 판단 결과와 자료가 부족한 이유를 설명합니다. */
    public record ConditionCheck(String key, CandidateStatus status, String explanation) {
    }

    /** 순위 계산에 반영한 항목별 점수와 그 근거를 전달합니다. */
    public record ScoreReason(String criterion, int score, String explanation, double appliedWeight) {
    }

    /** 현재 단계에서 확인한 조건을 기준으로 후보의 상태를 표시합니다. */
    public enum CandidateStatus {
        // 조건 충족(MATCHED), 확인 필요(NEEDS_REVIEW), 조건 불충족(NOT_MATCHED)을 구분합니다.
        MATCHED, NEEDS_REVIEW, NOT_MATCHED
    }

    /** 통근 정보와 시세 정보에 각각 자료 출처를 표시합니다. */
    public enum DataSource {
        // DEMO는 화면에서 시연용으로 표시할 예시 데이터입니다.
        ROUTE_API, RENTAL_TRANSACTIONS, DEMO
    }
}
