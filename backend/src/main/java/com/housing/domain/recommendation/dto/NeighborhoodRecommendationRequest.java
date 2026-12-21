/*
 * 마루 화면에서 입력한 동네 추천 조건을 백엔드로 전달하는 요청 DTO입니다.
 * COMMUTE는 통근 조건으로 1차 후보를 조회하고, FINAL은 주택 조건과 생활환경 선호까지 받아 최종 추천을 요청합니다.
 * 이 파일은 입력 형식을 검증합니다. 실제 후보 선정과 점수 계산은 추천 서비스에서 처리합니다.
 */
package com.housing.domain.recommendation.dto;

import jakarta.validation.Valid;
import jakarta.validation.constraints.AssertTrue;
import jakarta.validation.constraints.DecimalMax;
import jakarta.validation.constraints.DecimalMin;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Positive;
import jakarta.validation.constraints.PositiveOrZero;
import jakarta.validation.constraints.Size;

import java.math.BigDecimal;
import java.time.LocalTime;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

public record NeighborhoodRecommendationRequest(
        @NotNull Stage stage,
        @NotNull @Valid CommuteConditions commute,
        @Valid HousingConditions housing,
        // 중복 선택은 하나로 취급하고 선택 순서는 우선순위로 해석하지 않습니다.
        Set<@NotNull Preference> preferences,
        List<@NotNull Preference> preferenceOrder,
        Map<Preference, @NotNull @Positive @Max(999) Integer> maxWalkMinutes,
        UUID analysisId,
        Map<@NotNull Preference, @NotNull PreferenceContext> preferenceContexts,
        @Pattern(regexp = "[0-9]{1,4}(?:-[0-9]{1,2})?(?:\\(심야\\))?") String busRouteNumber
) {
    public NeighborhoodRecommendationRequest(Stage stage, CommuteConditions commute, HousingConditions housing,
                                             Set<Preference> preferences, List<Preference> preferenceOrder,
                                             Map<Preference, Integer> maxWalkMinutes, UUID analysisId) {
        this(stage, commute, housing, preferences, preferenceOrder, maxWalkMinutes, analysisId, Map.of());
    }

    public NeighborhoodRecommendationRequest(Stage stage, CommuteConditions commute, HousingConditions housing,
                                             Set<Preference> preferences, List<Preference> preferenceOrder,
                                             Map<Preference, Integer> maxWalkMinutes, UUID analysisId,
                                             Map<Preference, PreferenceContext> preferenceContexts) {
        this(stage, commute, housing, preferences, preferenceOrder, maxWalkMinutes, analysisId, preferenceContexts, null);
    }

    @AssertTrue(message = "버스 노선은 버스정류장을 선택한 최종 추천에서 사용할 수 있어요.")
    public boolean isBusRouteNumberValid() {
        return busRouteNumber == null || (stage == Stage.FINAL && preferences != null
                && preferences.contains(Preference.BUS_STOP));
    }

    public NeighborhoodRecommendationRequest {
        if (preferenceOrder == null) {
            preferenceOrder = List.of();
        }
        if (maxWalkMinutes == null) {
            maxWalkMinutes = Map.of();
        }
        if (preferenceContexts == null) {
            preferenceContexts = Map.of();
        }
    }

    @AssertTrue(message = "생활환경 우선순위는 선택한 항목을 중복 없이 지정해 주세요.")
    public boolean isPreferenceOrderValid() {
        return preferenceOrder.isEmpty() || (stage == Stage.FINAL && preferences != null
                && new HashSet<>(preferenceOrder).size() == preferenceOrder.size()
                && preferenceOrder.stream().allMatch(preference -> preference != null && preferences.contains(preference)));
    }

    @AssertTrue(message = "희망 도보 시간은 선택한 시설의 접근성 항목에만 지정해 주세요.")
    public boolean isMaxWalkMinutesValid() {
        return maxWalkMinutes.isEmpty() || (stage == Stage.FINAL && preferences != null
                && maxWalkMinutes.keySet().stream().allMatch(preference ->
                        preference != null && preferences.contains(preference)
                                && preference != Preference.RUNNING_ROUTE
                                && preference != Preference.QUIET_AT_NIGHT
                                && preference != Preference.AWAY_FROM_MAJOR_ROADS
                                && preference != Preference.GREEN_SURROUNDINGS
                                && preference != Preference.NIGHT_WALK
                                && preference != Preference.AIR_QUALITY));
    }

    @AssertTrue(message = "생활환경 후속 답변은 최종 추천에서 선택한 항목에 맞게 지정해 주세요.")
    public boolean isPreferenceContextsValid() {
        return preferenceContexts.isEmpty() || (stage == Stage.FINAL && preferences != null
                && preferenceContexts.entrySet().stream().allMatch(entry ->
                        entry.getValue() != null && entry.getKey() == entry.getValue().preference
                                && preferences.contains(entry.getKey())));
    }

    // 1차 후보 조회에는 주택 조건을 생략할 수 있습니다.
    @AssertTrue(message = "최종 추천에는 주택 조건이 필요합니다.")
    public boolean isHousingPresentForFinalStage() {
        return stage != Stage.FINAL || housing != null;
    }

    /** 확정된 근무지 좌표와 편도 통근 조건을 받습니다. 통근시간은 분, 직선거리는 미터입니다. */
    public record CommuteConditions(
            @NotBlank @Size(max = 100) String workplaceName,
            @NotNull @DecimalMin("-90") @DecimalMax("90") BigDecimal workplaceLatitude,
            @NotNull @DecimalMin("-180") @DecimalMax("180") BigDecimal workplaceLongitude,
            @NotNull TransportMode mode,
            @Positive Integer maxCommuteMinutes,
            @Positive Integer maxStraightLineDistanceMeters,
            // 출근 도착 시각은 선택 입력입니다.
            LocalTime arriveBy,
            @Pattern(regexp = "ALL|[0-9]{2}|[0-9]{5}|[0-9]{10}") String searchAreaCode
    ) {
        public CommuteConditions(String workplaceName, BigDecimal workplaceLatitude, BigDecimal workplaceLongitude,
                                 TransportMode mode, Integer maxCommuteMinutes, Integer maxStraightLineDistanceMeters,
                                 LocalTime arriveBy) {
            this(workplaceName, workplaceLatitude, workplaceLongitude, mode, maxCommuteMinutes,
                    maxStraightLineDistanceMeters, arriveBy, null);
        }

        // 두 상한 중 하나 이상을 받아야 후보 범위를 좁힐 수 있습니다.
        @AssertTrue(message = "통근시간 또는 직선거리 상한을 입력해 주세요.")
        public boolean isCommuteLimitPresent() {
            return maxCommuteMinutes != null || maxStraightLineDistanceMeters != null;
        }
    }

    /** 계약 유형과 집 조건을 받습니다. 모든 금액은 원 단위이며 전용면적은 제곱미터입니다. */
    public record HousingConditions(
            @NotNull LeaseType leaseType,
            BuildingType buildingType,
            RoomType roomType,
            @Positive BigDecimal minAreaSquareMeters,
            @PositiveOrZero Long maxDepositWon,
            @PositiveOrZero Long maxMonthlyRentWon,
            @PositiveOrZero Long maxManagementFeeWon,
            // 월세와 관리비를 합친 월 지출 상한입니다.
            @PositiveOrZero Long maxMonthlyCostWon
    ) {
    }

    public enum Stage {
        COMMUTE, FINAL
    }

    public enum TransportMode {
        // TRANSIT은 버스만, 지하철만, 버스와 지하철을 함께 타는 경로를 모두 허용합니다.
        CAR, BUS_ONLY, SUBWAY_ONLY, TRANSIT
    }

    public enum LeaseType {
        MONTHLY, JEONSE
    }

    public enum BuildingType {
        APARTMENT, ROW_OR_MULTI_UNIT, OFFICETEL, DETACHED_OR_MULTI_HOUSEHOLD
    }

    public enum RoomType {
        ONE_ROOM, ONE_AND_HALF_ROOM, TWO_ROOM
    }

    /** Identifies the context selected for a preference independently of the UI label. */
    public enum PreferenceContext {
        BUSAN_LINE_1(Preference.STATION_ACCESS),
        BUSAN_LINE_2(Preference.STATION_ACCESS),
        DONGHAE_LINE(Preference.STATION_ACCESS),
        ANY_RAIL_LINE(Preference.STATION_ACCESS),
        SHORT_WALK_AFTER_WORK(Preference.PARK),
        LONG_WEEKEND_WALK(Preference.PARK),
        DOG_WALK(Preference.PARK),
        GENERAL_CLINIC(Preference.CLINIC),
        INTERNAL_MEDICINE(Preference.CLINIC),
        DENTISTRY(Preference.CLINIC),
        OTOLARYNGOLOGY(Preference.CLINIC),
        CONVENIENCE_STORE_NEAR_HOME(Preference.CONVENIENCE_STORE),
        CONVENIENCE_STORE_ON_COMMUTE(Preference.CONVENIENCE_STORE),
        PHARMACY_NEAR_HOME(Preference.PHARMACY),
        PHARMACY_ON_COMMUTE(Preference.PHARMACY),
        PHARMACY_OPEN_WEEKENDS(Preference.PHARMACY),
        ROAD_TRAFFIC_NOISE(Preference.QUIET_AT_NIGHT),
        NIGHTLIFE_NOISE(Preference.QUIET_AT_NIGHT),
        BOTH_NOISE_SOURCES(Preference.QUIET_AT_NIGHT),
        STREET_LIGHTING(Preference.NIGHT_WALK),
        CCTV(Preference.NIGHT_WALK),
        BUSY_MAIN_STREETS(Preference.NIGHT_WALK),
        PM2_5(Preference.AIR_QUALITY),
        PM10(Preference.AIR_QUALITY),
        BOTH_PARTICULATE_MEASURES(Preference.AIR_QUALITY),
        RIVERSIDE_ROUTE(Preference.RUNNING_ROUTE),
        PARK_LOOP(Preference.RUNNING_ROUTE),
        LIGHTED_ROUTE(Preference.RUNNING_ROUTE);

        private final Preference preference;

        PreferenceContext(Preference preference) {
            this.preference = preference;
        }
    }

    public enum Preference {
        STATION_ACCESS, CONVENIENCE_STORE, HOUSEHOLD_GOODS_STORE,
        GROCERY_STORE, LAUNDROMAT, CLINIC, PHARMACY,
        PARK, RUNNING_ROUTE, GYM, QUIET_AT_NIGHT, AWAY_FROM_MAJOR_ROADS, GREEN_SURROUNDINGS,
        NIGHT_WALK, AIR_QUALITY, LIBRARY, CULTURAL_FACILITY, CAFE, RESTAURANT, BUS_STOP, PC_BANG
    }
}
