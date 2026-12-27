/** 동네 추천 경로 탐색 동작을 검증합니다. */
package com.housing.domain.recommendation.service;

import com.housing.domain.recommendation.dto.NeighborhoodRecommendationRequest;
import com.housing.domain.recommendation.dto.NeighborhoodRecommendationRequest.CommuteConditions;
import com.housing.domain.recommendation.dto.NeighborhoodRecommendationRequest.HousingConditions;
import com.housing.domain.recommendation.dto.NeighborhoodRecommendationRequest.LeaseType;
import com.housing.domain.recommendation.dto.NeighborhoodRecommendationRequest.Preference;
import com.housing.domain.recommendation.dto.NeighborhoodRecommendationRequest.Stage;
import com.housing.domain.recommendation.dto.NeighborhoodRecommendationRequest.TransportMode;
import com.housing.domain.recommendation.dto.NeighborhoodRecommendationResponse;
import com.housing.domain.recommendation.dto.NeighborhoodRecommendationResponse.CandidateStatus;
import com.housing.domain.recommendation.dto.NeighborhoodRecommendationResponse.CommuteLookupStatus;
import com.housing.domain.recommendation.service.KakaoFacilityClient.Facility;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.ObjectMapper;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.*;

class NeighborhoodRecommendationRoutingTest {
    private final MolitRentClient rent = mock(MolitRentClient.class);
    private final KakaoDrivingClient driving = mock(KakaoDrivingClient.class);
    private final KakaoTransitClient kakao = mock(KakaoTransitClient.class);
    private final OdsayTransitClient odsay = mock(OdsayTransitClient.class);
    private final KakaoFacilityClient places = mock(KakaoFacilityClient.class);
    private final BusanBusStopClient busStops = mock(BusanBusStopClient.class);
    private final KakaoWalkingClient walking = mock(KakaoWalkingClient.class);
    private final NeighborhoodRecommendationService service;

    NeighborhoodRecommendationRoutingTest() throws IOException {
        service = new NeighborhoodRecommendationService(rent, driving, kakao, odsay, places, walking, busStops,
                new ResidentialWalkingSampler(places, walking, busStops, new ObjectMapper()));
    }

    @Test
    void pcBangSearchExcludesArcadesAndUnrelatedPcStores() throws IOException {
        var client = new KakaoFacilityClient("", new ObjectMapper());
        byte[] body = """
                {"documents":[
                  {"id":"1","place_name":"대빵오락실","category_name":"가정,생활 > 여가시설 > 게임방,PC방","distance":"50","x":"129.13","y":"35.16"},
                  {"id":"2","place_name":"PC 수리점","category_name":"서비스 > 컴퓨터수리","distance":"60","x":"129.13","y":"35.16"},
                  {"id":"3","place_name":"컴온PC방 센텀점","category_name":"가정,생활 > 여가시설 > 게임방,PC방","distance":"125","x":"129.13","y":"35.16"},
                  {"id":"4","place_name":"피시하이","category_name":"가정,생활 > 여가시설 > 게임방,PC방","distance":"150","x":"129.13","y":"35.16"}
                ]}
                """.getBytes(StandardCharsets.UTF_8);
        var found = client.readFacilities(body, Preference.PC_BANG, null);
        assertEquals(List.of("컴온PC방 센텀점", "피시하이"), found.stream().map(Facility::name).toList());
        assertEquals(10, NeighborhoodRanker.targetMinutes(Preference.PC_BANG, Map.of()));
    }

    @Test
    void parkAndWalkingPathSearchRejectsUnrelatedKeywordMatches() throws IOException {
        var client = new KakaoFacilityClient("", new ObjectMapper());
        byte[] body = """
                {"documents":[
                  {"id":"1","place_name":"바다산책풀빌라","category_name":"여행 > 숙박 > 펜션","distance":"20","x":"129.13","y":"35.16"},
                  {"id":"2","place_name":"APEC나루공원 관리사무소","category_name":"서비스,산업 > 관리,운영 > 공원관리운영","distance":"50","x":"129.13","y":"35.16"},
                  {"id":"3","place_name":"경의선숲길","category_name":"여행 > 공원","distance":"100","x":"126.92","y":"37.55"},
                  {"id":"4","place_name":"수변산책로","category_name":"여행 > 관광,명소 > 산책로","distance":"150","x":"129.13","y":"35.16"},
                  {"id":"5","place_name":"경의선숲길","category_name":"여행 > 공원","distance":"100","x":"126.92","y":"37.55"}
                ]}
                """.getBytes(StandardCharsets.UTF_8);
        var found = client.readFacilities(body, Preference.PARK, null);
        assertEquals(List.of("경의선숲길", "수변산책로"), found.stream().map(Facility::name).toList());
    }

    @Test
    void listsDistrictsOnlyWithinTheRequestedProvince() {
        assertEquals("나주시", service.searchDistricts("12").get("12170"));
        assertEquals("해운대구", service.searchDistricts("26").get("26350"));
        assertFalse(service.searchDistricts("26").containsKey("12170"));
        assertTrue(service.searchDistricts("99").isEmpty());
    }

    @Test
    void nationwideAndDistrictSearchLimitRoutesAndKeepWorkplacesSeparateInCache() throws Exception {
        when(driving.findMinutes(any(), any())).thenReturn(java.util.OptionalInt.of(15));
        var analysisId = UUID.randomUUID();
        var lat = new java.math.BigDecimal("35.0212384");
        var lng = new java.math.BigDecimal("126.7903275");
        var destination = new CentumCandidateCatalog.Point(lat, lng);
        var commute = new CommuteConditions("Naju", lat, lng, TransportMode.CAR, 30, null, null, "ALL");
        var nationwide = new NeighborhoodRecommendationRequest(Stage.COMMUTE, commute, null, Set.of(), List.of(), Map.of(), analysisId);
        var initial = service.recommend(nationwide);
        assertEquals(5, initial.candidates().size());
        assertEquals("1217013400", initial.candidates().get(0).regionCode());
        verify(driving, times(5)).findMinutes(any(), eq(destination));
        service.recommend(nationwide);
        verify(driving, times(5)).findMinutes(any(), eq(destination));

        var updatedLat = lat.add(new java.math.BigDecimal("0.0001"));
        var updated = new CommuteConditions("Naju updated", updatedLat, lng, TransportMode.CAR, 30, null, null, "12170");
        var district = service.recommend(new NeighborhoodRecommendationRequest(Stage.COMMUTE, updated, null,
                Set.of(), List.of(), Map.of(), analysisId));
        assertEquals(5, district.candidates().size());
        assertTrue(district.candidates().stream().allMatch(row -> row.regionCode().startsWith("12170")));
        verify(driving, times(5)).findMinutes(any(), eq(new CentumCandidateCatalog.Point(updatedLat, lng)));
    }

    @Test
    void regionalTransitChecksTenOriginsAndKeepsAFasterCandidateOutsideTheNearestFive() throws Exception {
        var lat = new java.math.BigDecimal("35.0225");
        var lng = new java.math.BigDecimal("126.7892");
        var destination = new CentumCandidateCatalog.Point(lat, lng);
        try (var resource = getClass().getResourceAsStream("/regional-candidates.json")) {
            var catalog = RegionalCandidateCatalog.load(new ObjectMapper(), resource);
            var conditions = new CommuteConditions("Naju", lat, lng, TransportMode.TRANSIT, 30, null, null, "12170");
            var nearest = catalog.candidatesFor("12170").stream().sorted(java.util.Comparator.comparingInt(
                    candidate -> NeighborhoodCommuteEvaluator.straightLineDistanceMeters(candidate.origin(), conditions)))
                    .limit(10).toList();
            assertEquals("관정동", nearest.get(6).name());
            when(kakao.findRoute(any(), eq(destination), eq(TransportMode.TRANSIT)))
                    .thenReturn(Optional.of(new KakaoTransitClient.TransitRoute(40, 0)));
            when(kakao.findRoute(eq(nearest.get(6).origin()), eq(destination), eq(TransportMode.TRANSIT)))
                    .thenReturn(Optional.of(new KakaoTransitClient.TransitRoute(29, 0)));

            var analysisId = UUID.randomUUID();
            var request = new NeighborhoodRecommendationRequest(Stage.COMMUTE, conditions, null,
                    Set.of(), List.of(), Map.of(), analysisId);
            var result = service.recommend(request);
            assertEquals(5, result.candidates().size());
            assertEquals(nearest.get(6).regionCode(), result.candidates().get(0).regionCode());
            assertEquals(CandidateStatus.MATCHED, result.candidates().get(0).status());
            verify(kakao, times(10)).findRoute(any(), eq(destination), eq(TransportMode.TRANSIT));
            var housing = new HousingConditions(LeaseType.MONTHLY, null, null, null, 10_000_000L, 500_000L, null, null);
            var finalRequest = new NeighborhoodRecommendationRequest(Stage.FINAL, conditions, housing,
                    Set.of(), List.of(), Map.of(), analysisId);
            assertEquals(nearest.get(6).regionCode(), service.recommend(finalRequest).candidates().get(0).regionCode());
            verify(kakao, times(10)).findRoute(any(), eq(destination), eq(TransportMode.TRANSIT));
            verifyNoInteractions(odsay);
        }
    }

    @Test
    void nationwideCandidatesWithoutResidentialSamplesKeepAnUnscoredResult() throws Exception {
        when(driving.findMinutes(any(), any())).thenReturn(java.util.OptionalInt.of(15));
        var commute = new CommuteConditions("Naju", new java.math.BigDecimal("35.0212384"),
                new java.math.BigDecimal("126.7903275"), TransportMode.CAR, 30, null, null, "12170");
        var housing = new HousingConditions(LeaseType.MONTHLY, null, null, null, 10_000_000L, 500_000L, null, null);
        var result = service.recommend(new NeighborhoodRecommendationRequest(Stage.FINAL, commute, housing,
                Set.of(Preference.PARK), List.of(Preference.PARK), Map.of(), null));
        assertEquals(5, result.candidates().size());
        assertTrue(result.candidates().stream().allMatch(row -> row.status() == CandidateStatus.MATCHED && row.rank() == null));
        assertEquals(List.of("PARK"), result.excludedConfirmedCriteria());
    }

    @Test
    void regionalResidentialSamplesAndRealFacilityLookupsFeedTheExistingScoreCalculation() throws Exception {
        var regional = mock(RegionalResidentialSamples.class);
        var sampler = new ResidentialWalkingSampler(places, walking, busStops, new ObjectMapper(), regional);
        var regionalService = new NeighborhoodRecommendationService(rent, driving, kakao, odsay,
                places, walking, busStops, sampler);
        var code = "1217013400";
        var lat = new java.math.BigDecimal("35.0212384");
        var lng = new java.math.BigDecimal("126.7903275");
        var buildings = java.util.stream.IntStream.range(0, 35)
                .mapToObj(i -> new RegionalResidentialSamples.Building(i, 126.79 + i * 0.0001, 35.02 + i * 0.00001))
                .toList();
        var samples = RegionalResidentialSamples.buildSamples(code, buildings);
        assertEquals(10, samples.size());
        assertEquals(35, samples.stream().mapToInt(ResidentialWalkingSampler.Sample::representedBuildings).sum());
        when(regional.loadAvailable(eq(List.of(code)))).thenReturn(Map.of(code, samples));
        when(driving.findMinutes(any(), any())).thenReturn(java.util.OptionalInt.of(15));
        when(places.findNearby(any(), eq(Preference.PARK)))
                .thenReturn(List.of(new Facility("공원", new CentumCandidateCatalog.Point(lat, lng), 100)));
        when(walking.findRoute(any(), any())).thenReturn(Optional.of(new KakaoWalkingClient.WalkingRoute(420, 500)));

        var commute = new CommuteConditions("Naju", lat, lng, TransportMode.CAR, 30, null, null, code);
        var housing = new HousingConditions(LeaseType.MONTHLY, null, null, null, 10_000_000L, 500_000L, null, null);
        var result = regionalService.recommend(new NeighborhoodRecommendationRequest(Stage.FINAL, commute, housing,
                Set.of(Preference.PARK), List.of(Preference.PARK), Map.of(Preference.PARK, 10), null));
        assertEquals(1, result.candidates().size());
        assertEquals(100, result.candidates().get(0).totalScore());
        assertEquals(1, result.candidates().get(0).rank());
        var evidence = result.walkingEvidenceByRegion().get(code).get(Preference.PARK);
        assertEquals(new NeighborhoodRecommendationResponse.WalkingEvidence(10, 10, false, false), evidence);

        var tooFar = regionalService.recommend(new NeighborhoodRecommendationRequest(Stage.FINAL, commute, housing,
                Set.of(Preference.PARK), List.of(Preference.PARK), Map.of(Preference.PARK, 5), null));
        assertEquals(0, tooFar.candidates().get(0).totalScore());
        assertTrue(tooFar.excludedConfirmedCriteria().isEmpty());
        assertEquals(evidence, tooFar.walkingEvidenceByRegion().get(code).get(Preference.PARK));
        verify(walking, times(10)).findRoute(any(), any());

        var freshSampler = new ResidentialWalkingSampler(places, walking, busStops, new ObjectMapper(), regional);
        var quotaLimited = new NeighborhoodRecommendationService(rent, driving, kakao, odsay,
                places, walking, busStops, freshSampler);
        when(walking.findRoute(any(), any())).thenThrow(new RouteQuotaCooldown().exceeded());
        var blocked = quotaLimited.recommend(new NeighborhoodRecommendationRequest(Stage.FINAL, commute, housing,
                Set.of(Preference.PARK), List.of(Preference.PARK), Map.of(Preference.PARK, 5), null));
        assertNull(blocked.candidates().get(0).totalScore());
        assertEquals(List.of("PARK"), blocked.excludedConfirmedCriteria());
        assertEquals(new NeighborhoodRecommendationResponse.WalkingEvidence(10, 0, true, false),
                blocked.walkingEvidenceByRegion().get(code).get(Preference.PARK));
    }

    @Test
    void usesExactSecondsAndBuildingWeightsAndExcludesUnknownPoints() {
        var point = CentumCandidateCatalog.WORKPLACE;
        var atLimit = new ResidentialWalkingSampler.Observation("A",
                new ResidentialWalkingSampler.Sample("a", point, 100), ResidentialWalkingSampler.Status.AVAILABLE,
                null, new KakaoWalkingClient.WalkingRoute(600, 700));
        var overLimit = new ResidentialWalkingSampler.Observation("A",
                new ResidentialWalkingSampler.Sample("b", point, 50), ResidentialWalkingSampler.Status.AVAILABLE,
                null, new KakaoWalkingClient.WalkingRoute(601, 700));
        var unknown = new ResidentialWalkingSampler.Observation("A",
                new ResidentialWalkingSampler.Sample("c", point, 80), ResidentialWalkingSampler.Status.UNAVAILABLE,
                null, null);

        var summary = NeighborhoodRanker.summarize(List.of(atLimit, overLimit, unknown), 10);
        assertEquals(3, summary.total());
        assertEquals(2, summary.measured());
        assertEquals(1, summary.fulfilled());
        assertEquals(150, summary.measuredWeight());
        assertEquals(100, summary.fulfilledWeight());

        var result = NeighborhoodRanker.rank(List.of(new NeighborhoodRanker.RankingCandidate("A",
                CandidateStatus.MATCHED, 15, Map.of(Preference.PARK, summary))), Set.of(Preference.PARK), List.of());
        assertTrue(result.confirmed().candidates().isEmpty());
        assertEquals(List.of("PARK"), result.confirmed().excludedCriteria());
    }

    @Test
    void ranksVerifiedAreaMetricsAndShowsPubDistributionWithoutWalkingQueries() throws Exception {
        when(kakao.findRoute(any(), any(), eq(TransportMode.BUS_ONLY)))
                .thenReturn(Optional.of(new KakaoTransitClient.TransitRoute(14, 0)));
        var work = CentumCandidateCatalog.WORKPLACE;
        var commute = new CommuteConditions("Centum", work.latitude(), work.longitude(),
                TransportMode.BUS_ONLY, 30, null, null);
        var housing = new HousingConditions(LeaseType.MONTHLY, null, null, null, 10_000_000L, 500_000L, null, null);
        var road = Preference.AWAY_FROM_MAJOR_ROADS;
        var green = Preference.GREEN_SURROUNDINGS;
        var night = Preference.QUIET_AT_NIGHT;
        var response = service.recommend(new NeighborhoodRecommendationRequest(Stage.FINAL, commute, housing,
                Set.of(road, green, night), List.of(road, green), Map.of(), null));
        var best = response.candidates().get(0);

        assertEquals("우동", best.name());
        assertEquals(62, best.totalScore());
        assertEquals(3, response.candidates().size());
        assertTrue(response.excludedConfirmedCriteria().isEmpty());
        for (var candidate : response.candidates()) {
            assertEquals(Set.of(road.name(), green.name()), candidate.scoreReasons().stream()
                    .map(NeighborhoodRecommendationResponse.ScoreReason::criterion).collect(java.util.stream.Collectors.toSet()));
            assertTrue(candidate.conditionChecks().stream().anyMatch(check -> check.key().equals("NIGHTLIFE_DISTRIBUTION")));
        }
        assertTrue(best.scoreReasons().stream().anyMatch(reason -> reason.explanation().contains("76.6%")));
        assertTrue(best.scoreReasons().stream().anyMatch(reason -> reason.explanation().contains("33.4%")));
        verifyNoInteractions(places, walking);
    }

    private static NeighborhoodRanker.Coverage coverage(int percent, int averageSeconds) {
        return new NeighborhoodRanker.Coverage(10, 10, percent / 10, 100, percent,
                (long) percent * averageSeconds, 10);
    }

    @Test
    void usesDesignWeightsSoChangingThePriorityMovesTheRanking() {
        var matched = CandidateStatus.MATCHED;
        var park = Preference.PARK;
        var store = Preference.CONVENIENCE_STORE;
        var candidates = List.of(
                new NeighborhoodRanker.RankingCandidate("우동", matched, null, Map.of(park, coverage(100, 480), store, coverage(100, 240))),
                new NeighborhoodRanker.RankingCandidate("재송동", matched, null, Map.of(park, coverage(20, 360), store, coverage(90, 180))),
                new NeighborhoodRanker.RankingCandidate("광안동", matched, null, Map.of(park, coverage(80, 360), store, coverage(10, 240))));

        // 공원 1순위: 가중치 2/3, 1/3
        var parkFirst = NeighborhoodRanker.rank(candidates, Set.of(park, store), List.of(park, store))
                .confirmed().candidates();
        assertEquals(List.of("우동", "광안동", "재송동"), regions(parkFirst));
        assertEquals(List.of(100, 57, 43), scores(parkFirst));
        assertEquals(List.of(1, 2, 3), ranks(parkFirst));

        // 편의점 1순위로 바꾸면 재송동이 광안동을 앞섭니다.
        var storeFirst = NeighborhoodRanker.rank(candidates, Set.of(park, store), List.of(store, park))
                .confirmed().candidates();
        assertEquals(List.of("우동", "재송동", "광안동"), regions(storeFirst));
        assertEquals(List.of(100, 67, 33), scores(storeFirst));
    }

    @Test
    void appliesDefaultTargetsWhenNoWalkingLimitIsGiven() {
        assertEquals(10, NeighborhoodRanker.targetMinutes(Preference.PARK, Map.of()));
        assertEquals(5, NeighborhoodRanker.targetMinutes(Preference.CONVENIENCE_STORE, Map.of()));
        assertEquals(15, NeighborhoodRanker.targetMinutes(Preference.PARK, Map.of(Preference.PARK, 15)));
    }

    @Test
    void breaksTiesByWalkingThenCommuteAndSharesTheRankWhenBothMatch() {
        var matched = CandidateStatus.MATCHED;
        var park = Preference.PARK;
        var candidates = List.of(
                new NeighborhoodRanker.RankingCandidate("A", matched, 20, Map.of(park, coverage(100, 180))),
                new NeighborhoodRanker.RankingCandidate("B", matched, 15, Map.of(park, coverage(100, 300))),
                new NeighborhoodRanker.RankingCandidate("C", matched, 25, Map.of(park, coverage(100, 300))),
                new NeighborhoodRanker.RankingCandidate("D", matched, 15, Map.of(park, coverage(100, 300))));

        var ranked = NeighborhoodRanker.rank(candidates, Set.of(park), List.of(park))
                .confirmed().candidates();

        assertEquals(List.of(100, 100, 100, 100), scores(ranked));
        assertEquals(List.of("A", "B", "D", "C"), regions(ranked));
        assertEquals(List.of(1, 2, 2, 4), ranks(ranked));
    }

    @Test
    void scoresReferenceCandidatesWithoutRankingThem() {
        var park = Preference.PARK;
        var candidates = List.of(
                new NeighborhoodRanker.RankingCandidate("A", CandidateStatus.MATCHED, 20, Map.of(park, coverage(0, 0))),
                new NeighborhoodRanker.RankingCandidate("B", CandidateStatus.NEEDS_REVIEW, null, Map.of(park, coverage(100, 240))),
                new NeighborhoodRanker.RankingCandidate("C", CandidateStatus.NOT_MATCHED, 50, Map.of(park, coverage(100, 60))));

        var ranking = NeighborhoodRanker.rank(candidates, Set.of(park), List.of(park));

        assertEquals(List.of("A"), regions(ranking.confirmed().candidates()));
        assertEquals(List.of(1), ranks(ranking.confirmed().candidates()));
        assertEquals(List.of("B"), regions(ranking.reference().candidates()));
        assertEquals(List.of(100), scores(ranking.reference().candidates()));
        assertNull(ranking.reference().candidates().get(0).rank());
    }

    @Test
    void compactsWeightsAfterExcludingAnUnmeasuredCriterion() {
        var matched = CandidateStatus.MATCHED;
        var park = Preference.PARK;
        var store = Preference.CONVENIENCE_STORE;
        var gym = Preference.GYM;
        var order = List.of(park, store, gym);
        var candidates = List.of(
                new NeighborhoodRanker.RankingCandidate("A", matched, null, Map.of(store, coverage(100, 420), gym, coverage(50, 360))),
                new NeighborhoodRanker.RankingCandidate("B", matched, null, Map.of(park, coverage(100, 60), store, coverage(50, 420), gym, coverage(100, 60))));

        var result = NeighborhoodRanker.rank(candidates, Set.copyOf(order), order).confirmed();

        assertEquals(List.of("PARK"), result.excludedCriteria());
        assertEquals(List.of(83, 67), scores(result.candidates()));
        for (var candidate : result.candidates()) {
            var weights = candidate.reasons().stream().collect(java.util.stream.Collectors.toMap(
                    NeighborhoodRecommendationResponse.ScoreReason::criterion,
                    NeighborhoodRecommendationResponse.ScoreReason::appliedWeight));
            assertEquals(Map.of(store.name(), 2.0 / 3, gym.name(), 1.0 / 3), weights);
        }
    }

    @Test
    void dividesRemainingWeightEquallyBetweenUnrankedCriteria() {
        var park = Preference.PARK;
        var store = Preference.CONVENIENCE_STORE;
        var gym = Preference.GYM;
        var coverage = coverage(70, 300);
        var candidate = new NeighborhoodRanker.RankingCandidate("A", CandidateStatus.MATCHED, 15,
                Map.of(park, coverage, store, coverage, gym, coverage));
        var result = NeighborhoodRanker.rank(List.of(candidate), Set.of(park, store, gym), List.of(park));
        var weights = result.confirmed().candidates().get(0).reasons().stream()
                .collect(java.util.stream.Collectors.toMap(NeighborhoodRecommendationResponse.ScoreReason::criterion,
                        NeighborhoodRecommendationResponse.ScoreReason::appliedWeight));

        assertEquals(Map.of(park.name(), 0.5, store.name(), 0.25, gym.name(), 0.25), weights);
    }

    @Test
    void separatesCandidatesByCommuteResultOnly() throws Exception {
        when(kakao.findRoute(any(), any(), eq(TransportMode.BUS_ONLY)))
                .thenReturn(Optional.of(new KakaoTransitClient.TransitRoute(14, 0)))
                .thenReturn(Optional.empty())
                .thenThrow(new IOException("Unavailable"));
        when(odsay.findRoute(any(), any(), eq(TransportMode.BUS_ONLY))).thenThrow(new IOException("Unavailable"));
        var park = new Facility("Fixture park", CentumCandidateCatalog.WORKPLACE, 300);
        when(places.findNearby(any(), eq(Preference.PARK))).thenReturn(List.of(park));
        when(walking.findRoute(any(), any())).thenAnswer(call -> {
            var origin = (CentumCandidateCatalog.Point) call.getArgument(0);
            return Optional.of(origin.longitude().doubleValue() >= 129.13
                    ? new KakaoWalkingClient.WalkingRoute(360, 400)
                    : new KakaoWalkingClient.WalkingRoute(720, 800));
        });

        var work = CentumCandidateCatalog.WORKPLACE;
        var commute = new CommuteConditions("Centum", work.latitude(), work.longitude(),
                TransportMode.BUS_ONLY, 30, null, null);
        var housing = new HousingConditions(LeaseType.MONTHLY, null, null, null, 10_000_000L, 500_000L, null, null);
        var result = service.recommend(new NeighborhoodRecommendationRequest(Stage.FINAL, commute, housing,
                Set.of(Preference.PARK), List.of(Preference.PARK), Map.of(), null));

        var byName = new java.util.HashMap<String, NeighborhoodRecommendationResponse.Candidate>();
        result.candidates().forEach(candidate -> byName.put(candidate.name(), candidate));

        // 통근 확인: 주택 조건이 미확인이어도 순위 대상입니다.
        var ranked = byName.get("우동");
        assertEquals(CandidateStatus.MATCHED, ranked.status());
        assertEquals(1, ranked.rank());
        assertEquals(100, ranked.totalScore());
        assertTrue(ranked.conditionChecks().stream().anyMatch(check -> check.status() == CandidateStatus.NEEDS_REVIEW));

        // 선택한 수단으로 경로 없음: 제외합니다.
        var noRoute = byName.get("재송동");
        assertEquals(CandidateStatus.NOT_MATCHED, noRoute.status());
        assertNull(noRoute.rank());
        assertNull(noRoute.referenceScore());

        // 경로 API 장애: 점수는 보여주되 순위는 붙이지 않습니다.
        var unavailable = byName.get("광안동");
        assertEquals(CandidateStatus.NEEDS_REVIEW, unavailable.status());
        assertEquals(CommuteLookupStatus.UNAVAILABLE, unavailable.commute().lookupStatus());
        assertNull(unavailable.rank());
        assertNull(unavailable.referenceRank());
        assertEquals(0, unavailable.referenceScore());

        assertEquals(List.of(CandidateStatus.MATCHED, CandidateStatus.NEEDS_REVIEW, CandidateStatus.NOT_MATCHED),
                result.candidates().stream().map(NeighborhoodRecommendationResponse.Candidate::status).toList());
    }

    @Test
    void doesNotDowngradeACommuteMatchBecauseOfArrivalTime() {
        var work = CentumCandidateCatalog.WORKPLACE;
        var commute = new CommuteConditions("Centum", work.latitude(), work.longitude(),
                TransportMode.BUS_ONLY, 30, null, java.time.LocalTime.of(9, 0));

        var evaluation = NeighborhoodCommuteEvaluator.evaluate(commute,
                CentumCandidateCatalog.NEIGHBORHOODS.get(0).origin(), 20, CommuteLookupStatus.AVAILABLE);

        assertEquals(CandidateStatus.MATCHED, evaluation.status());
        assertTrue(evaluation.checks().stream().anyMatch(check -> check.key().equals("ARRIVAL_TIME")));
    }

    @Test
    void keepsThePlaceAndReusesCommuteWhenWalkingQuotaIsExhausted() throws Exception {
        when(kakao.findRoute(any(), any(), eq(TransportMode.BUS_ONLY)))
                .thenReturn(Optional.of(new KakaoTransitClient.TransitRoute(14, 0)));
        var place = new Facility("Fixture convenience store", CentumCandidateCatalog.WORKPLACE, 230);
        when(places.findNearby(any(), eq(Preference.CONVENIENCE_STORE))).thenReturn(List.of(place, place, place));
        when(walking.findRoute(any(), any())).thenThrow(new RouteQuotaCooldown().exceeded());

        var analysisId = UUID.randomUUID();
        var preview = service.recommend(request(Stage.COMMUTE, analysisId, 30));
        assertEquals(3, preview.candidates().size());

        var progress = new ArrayList<NeighborhoodRecommendationService.FacilityProgress>();
        var result = service.recommend(request(Stage.FINAL, analysisId, 20), progress::add);
        assertEquals(3, progress.size());
        for (var candidate : result.candidates()) {
            assertEquals(14, candidate.commute().minutes());
            var facility = candidate.facilities().get(0);
            assertEquals("Fixture convenience store", facility.name());
            assertEquals(place.position().latitude(), facility.latitude());
            assertNull(facility.walkingMinutes());
            assertFalse(facility.includedInScore());
            assertTrue(candidate.scoreReasons().stream()
                    .noneMatch(reason -> reason.criterion().equals("CONVENIENCE_STORE")));
        }
        verify(kakao, times(3)).findRoute(any(), any(), eq(TransportMode.BUS_ONLY));
        verify(walking, times(4)).findRoute(any(), any());
        verifyNoInteractions(odsay);
    }

    @Test
    void triesOdsayOnlyWhenKakaoFailsAndReportsQuotaWithoutInventingATime() throws Exception {
        when(kakao.findRoute(any(), any(), eq(TransportMode.BUS_ONLY))).thenThrow(new IOException("Unavailable"));
        when(odsay.findRoute(any(), any(), eq(TransportMode.BUS_ONLY)))
                .thenReturn(Optional.of(new OdsayTransitClient.TransitRoute(19, 1)))
                .thenThrow(new RouteQuotaCooldown().exceeded());
        var result = service.recommend(request(Stage.COMMUTE, null, 30));
        assertEquals(1, result.candidates().stream().filter(row -> Integer.valueOf(19).equals(row.commute().minutes())).count());
        assertEquals(2, result.candidates().stream().filter(row -> row.commute().minutes() == null
                && row.commute().lookupStatus() == CommuteLookupStatus.QUOTA_EXCEEDED).count());
    }

    @Test
    void usesOnlyTheRequestedTransportAndDiscoversQuotaErrorWithHttp200() throws Exception {
        var mapper = new ObjectMapper();
        var client = new KakaoTransitClient("", mapper);
        byte[] response = """
                {"status":"OK","routes":[{"properties":{"type":"BUS","totalTime":841}},
                {"properties":{"type":"SUBWAY","totalTime":1000}},
                {"properties":{"type":"BUS_AND_SUBWAY","totalTime":620,"transfers":1}}]}
                """.getBytes(StandardCharsets.UTF_8);
        assertEquals(15, client.readRoute(response, TransportMode.BUS_ONLY).orElseThrow().minutes());
        assertEquals(17, client.readRoute(response, TransportMode.SUBWAY_ONLY).orElseThrow().minutes());
        assertEquals(11, client.readRoute(response, TransportMode.TRANSIT).orElseThrow().minutes());

        var backup = new OdsayTransitClient("", mapper);
        byte[] quotaResponse = """
                {"error":[{"code":"429","msg":"Daily quota exceeded"}]}
                """.getBytes(StandardCharsets.UTF_8);
        assertThrows(RouteQuotaCooldown.QuotaExceededException.class,
                () -> backup.readRoute(quotaResponse, TransportMode.BUS_ONLY));

        var cooldown = new RouteQuotaCooldown();
        assertThrows(RouteQuotaCooldown.QuotaExceededException.class,
                () -> cooldown.checkKakaoResponse(400, "{\"code\":-10}".getBytes(StandardCharsets.UTF_8), mapper));
        assertThrows(RouteQuotaCooldown.QuotaExceededException.class, cooldown::check);
    }

    private static List<String> regions(List<NeighborhoodRanker.RankedCandidate> ranked) {
        return ranked.stream().map(NeighborhoodRanker.RankedCandidate::regionCode).toList();
    }

    private static List<Integer> scores(List<NeighborhoodRanker.RankedCandidate> ranked) {
        return ranked.stream().map(NeighborhoodRanker.RankedCandidate::totalScore).toList();
    }

    private static List<Integer> ranks(List<NeighborhoodRanker.RankedCandidate> ranked) {
        return ranked.stream().map(NeighborhoodRanker.RankedCandidate::rank).toList();
    }

    @Test
    void rechecksWithOdsayWhenKakaoFindsNoRoute() throws Exception {
        when(kakao.findRoute(any(), any(), eq(TransportMode.BUS_ONLY))).thenReturn(Optional.empty());
        when(odsay.findRoute(any(), any(), eq(TransportMode.BUS_ONLY)))
                .thenReturn(Optional.of(new OdsayTransitClient.TransitRoute(21, 1)));

        var result = service.recommend(request(Stage.COMMUTE, null, 30));

        assertTrue(result.candidates().stream().allMatch(row -> row.status() == CandidateStatus.MATCHED
                && Integer.valueOf(21).equals(row.commute().minutes())));
    }

    @Test
    void extendsTheRentWindowToSixMonthsWhenTheSampleIsSmall() throws Exception {
        when(rent.isConfigured()).thenReturn(true);
        var twoPerMonth = List.of(new MolitRentClient.RentTransaction("우동", 10_000_000, 500_000),
                new MolitRentClient.RentTransaction("우동", 20_000_000, 600_000));
        when(rent.fetch(eq(NeighborhoodRecommendationRequest.BuildingType.APARTMENT), any(), any()))
                .thenReturn(twoPerMonth);

        var housing = service.recommend(request(Stage.FINAL, null, 30)).candidates().stream()
                .filter(row -> row.name().equals("우동")).findFirst().orElseThrow().housing();

        // 3개월 6건이라 6개월로 넓히고, 12건이 되어 중앙값을 냅니다.
        var latest = java.time.YearMonth.now(java.time.ZoneId.of("Asia/Seoul")).minusMonths(1);
        assertEquals(12, housing.transactionCount());
        assertEquals(550_000L, housing.medianMonthlyRentWon());
        assertEquals(latest, housing.transactionMonth());
        assertEquals(latest.minusMonths(5), housing.firstTransactionMonth());
    }

    @Test
    void withholdsTheMedianWhenSixMonthsStillHaveTooFewTransactions() throws Exception {
        when(rent.isConfigured()).thenReturn(true);
        when(rent.fetch(eq(NeighborhoodRecommendationRequest.BuildingType.APARTMENT), any(), any()))
                .thenReturn(List.of(new MolitRentClient.RentTransaction("우동", 10_000_000, 500_000)));

        var candidate = service.recommend(request(Stage.FINAL, null, 30)).candidates().stream()
                .filter(row -> row.name().equals("우동")).findFirst().orElseThrow();

        assertEquals(6, candidate.housing().transactionCount());
        assertNull(candidate.housing().medianMonthlyRentWon());
        assertTrue(candidate.conditionChecks().stream().anyMatch(check ->
                check.key().equals("AREA_RENT_DATA") && check.explanation().startsWith("시세 자료 부족")));
    }

    @Test
    void exposesTheSameCandidateLocationsUsedForRanking() {
        var catalog = service.candidateCatalog();
        assertEquals(CentumCandidateCatalog.WORKPLACE.latitude(), catalog.workplace().latitude());
        assertEquals(CentumCandidateCatalog.NEIGHBORHOODS.stream().map(CentumCandidateCatalog.Neighborhood::name).toList(),
                catalog.neighborhoods().stream().map(NeighborhoodRecommendationResponse.CandidateLocation::name).toList());
    }

    @Test
    void ranksConfirmedBusStopsAndKeepsMissingRoutesOutOfTheScore() throws Exception {
        when(kakao.findRoute(any(), any(), eq(TransportMode.BUS_ONLY)))
                .thenReturn(Optional.of(new KakaoTransitClient.TransitRoute(14, 0)));
        var work = CentumCandidateCatalog.WORKPLACE;
        var commute = new CommuteConditions("Centum", work.latitude(), work.longitude(),
                TransportMode.BUS_ONLY, 30, null, null);
        var housing = new HousingConditions(LeaseType.MONTHLY, null, null, null, 10_000_000L, 500_000L, null, null);
        var request = new NeighborhoodRecommendationRequest(Stage.FINAL, commute, housing,
                Set.of(Preference.BUS_STOP), List.of(Preference.BUS_STOP), Map.of(Preference.BUS_STOP, 5),
                null, Map.of(), "1003");

        Set<String> stopIds = Set.of("BSB100000001");
        when(busStops.findRouteStopIds("1003")).thenReturn(stopIds);
        when(busStops.findNearby(any(), eq("1003"), eq(stopIds)))
                .thenReturn(List.of(new Facility("Bus stop fixture", work, 200)));
        when(walking.findRoute(any(), any()))
                .thenReturn(Optional.of(new KakaoWalkingClient.WalkingRoute(180, 240)));

        var found = service.recommend(request);
        verify(busStops, times(1)).findRouteStopIds("1003");
        assertTrue(found.candidates().stream().allMatch(candidate -> candidate.totalScore() == 100
                && candidate.facilities().stream().anyMatch(facility -> facility.preference() == Preference.BUS_STOP
                        && !facility.includedInScore())));

        when(busStops.findRouteStopIds("1003")).thenReturn(Set.of());
        when(busStops.findNearby(any(), eq("1003"), eq(Set.of()))).thenReturn(List.of());
        var missing = service.recommend(request);
        assertTrue(missing.excludedConfirmedCriteria().contains("BUS_STOP"));
        assertTrue(missing.candidates().stream().allMatch(candidate -> candidate.facilities().isEmpty()
                && candidate.conditionChecks().stream().anyMatch(check -> check.key().equals("BUS_ROUTE"))));
        verify(busStops, never()).findNearby(any(), isNull(), any());
    }

    @Test
    void capsFivePreferencesAtOneRoutePerSampleAndCenter() throws Exception {
        var preferences = List.of(Preference.PARK, Preference.GYM, Preference.LIBRARY,
                Preference.CAFE, Preference.PHARMACY);
        var request = request(Stage.FINAL, null, 30);
        when(kakao.findRoute(any(), any(), eq(TransportMode.BUS_ONLY)))
                .thenReturn(Optional.of(new KakaoTransitClient.TransitRoute(14, 0)));
        var place = new Facility("Fixture", CentumCandidateCatalog.WORKPLACE, 100);
        when(places.findNearby(any(), any(Preference.class))).thenReturn(List.of(place, place, place));
        when(walking.findRoute(any(), any())).thenReturn(Optional.of(new KakaoWalkingClient.WalkingRoute(60, 75)));
        var ranked = service.recommend(new NeighborhoodRecommendationRequest(Stage.FINAL, request.commute(),
                request.housing(), Set.copyOf(preferences), preferences, Map.of(), null));

        verify(walking, times(165)).findRoute(any(), any());
        assertTrue(ranked.candidates().stream().allMatch(candidate -> candidate.totalScore() == 100
                && candidate.scoreReasons().size() == 5));
    }

    @Test
    void loadsNearbyStopsFromThePublicCoordinateCatalog() {
        var catalog = new BusanBusStopClient(new ObjectMapper());

        for (var neighborhood : CentumCandidateCatalog.NEIGHBORHOODS) {
            var nearby = catalog.findNearby(neighborhood.origin(), null, Set.of());
            assertEquals(3, nearby.size());
            assertTrue(nearby.stream().allMatch(stop -> stop.straightLineMeters() < 1000));
            assertTrue(catalog.findNearby(neighborhood.origin(), "1003", Set.of()).isEmpty());
        }
    }

    private NeighborhoodRecommendationRequest request(Stage stage, UUID analysisId, int maxMinutes) {
        var work = CentumCandidateCatalog.WORKPLACE;
        var commute = new CommuteConditions("Centum", work.latitude(), work.longitude(),
                TransportMode.BUS_ONLY, maxMinutes, null, null);
        var housing = stage == Stage.FINAL
                ? new HousingConditions(LeaseType.MONTHLY, null, null, null, null, null, null, null)
                : null;
        return new NeighborhoodRecommendationRequest(stage, commute, housing,
                stage == Stage.FINAL ? Set.of(Preference.CONVENIENCE_STORE) : Set.of(),
                List.of(), Map.of(), analysisId);
    }
}
