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
    private final KakaoWalkingClient walking = mock(KakaoWalkingClient.class);
    private final NeighborhoodRecommendationService service =
            new NeighborhoodRecommendationService(rent, driving, kakao, odsay, places, walking);

    @Test
    void givesFullScoreWithinTheTargetAndDecaysLinearlyBeyondIt() {
        // 0점 시점 = 목표 + max(목표, 10분)
        assertEquals(100, NeighborhoodRanker.itemScore(10, 10));
        assertEquals(80, NeighborhoodRanker.itemScore(12, 10));
        assertEquals(0, NeighborhoodRanker.itemScore(20, 10));
        assertEquals(0, NeighborhoodRanker.itemScore(35, 10));
        assertEquals(70, NeighborhoodRanker.itemScore(8, 5));
        assertEquals(0, NeighborhoodRanker.itemScore(15, 5));
        assertEquals(50, NeighborhoodRanker.itemScore(45, 30));
    }

    @Test
    void usesDesignWeightsSoChangingThePriorityMovesTheRanking() {
        var matched = CandidateStatus.MATCHED;
        var park = Preference.PARK;
        var store = Preference.CONVENIENCE_STORE;
        var limits = Map.of(park, 10, store, 5);
        var candidates = List.of(
                new NeighborhoodRanker.RankingCandidate("우동", matched, Map.of(park, 8, store, 4)),
                new NeighborhoodRanker.RankingCandidate("재송동", matched, Map.of(park, 12, store, 3)),
                new NeighborhoodRanker.RankingCandidate("광안동", matched, Map.of(park, 9, store, 8)));

        // 공원 1순위: 가중치 2/3, 1/3
        var parkFirst = NeighborhoodRanker.rank(candidates, Set.of(park, store), List.of(park, store), limits)
                .confirmed().candidates();
        assertEquals(List.of("우동", "광안동", "재송동"), regions(parkFirst));
        assertEquals(List.of(100, 90, 87), scores(parkFirst));
        assertEquals(List.of(1, 2, 3), ranks(parkFirst));

        // 편의점 1순위로 바꾸면 재송동이 광안동을 앞섭니다.
        var storeFirst = NeighborhoodRanker.rank(candidates, Set.of(park, store), List.of(store, park), limits)
                .confirmed().candidates();
        assertEquals(List.of("우동", "재송동", "광안동"), regions(storeFirst));
        assertEquals(List.of(100, 93, 80), scores(storeFirst));
    }

    @Test
    void appliesDefaultTargetsWhenNoWalkingLimitIsGiven() {
        var matched = CandidateStatus.MATCHED;
        var park = Preference.PARK;
        var candidates = List.of(
                new NeighborhoodRanker.RankingCandidate("A", matched, Map.of(park, 15)),
                new NeighborhoodRanker.RankingCandidate("B", matched, Map.of(park, 4)));

        var ranked = NeighborhoodRanker.rank(candidates, Set.of(park), List.of(park), Map.of())
                .confirmed().candidates();

        // 기본 목표 10분: 4분은 100점, 15분은 50점이라 더 이상 모두 공동 1위가 되지 않습니다.
        assertEquals(List.of("B", "A"), regions(ranked));
        assertEquals(List.of(100, 50), scores(ranked));
        assertEquals(List.of(1, 2), ranks(ranked));
        assertTrue(ranked.get(1).reasons().get(0).explanation().contains("(기본)"));
    }

    @Test
    void breaksTiesByWalkingThenCommuteAndSharesTheRankWhenBothMatch() {
        var matched = CandidateStatus.MATCHED;
        var park = Preference.PARK;
        var candidates = List.of(
                new NeighborhoodRanker.RankingCandidate("A", matched, 20, Map.of(park, 3)),
                new NeighborhoodRanker.RankingCandidate("B", matched, 15, Map.of(park, 5)),
                new NeighborhoodRanker.RankingCandidate("C", matched, 25, Map.of(park, 5)),
                new NeighborhoodRanker.RankingCandidate("D", matched, 15, Map.of(park, 5)));

        var ranked = NeighborhoodRanker.rank(candidates, Set.of(park), List.of(park), Map.of(park, 10))
                .confirmed().candidates();

        assertEquals(List.of(100, 100, 100, 100), scores(ranked));
        assertEquals(List.of("A", "B", "D", "C"), regions(ranked));
        assertEquals(List.of(1, 2, 2, 4), ranks(ranked));
    }

    @Test
    void scoresReferenceCandidatesWithoutRankingThem() {
        var park = Preference.PARK;
        var candidates = List.of(
                new NeighborhoodRanker.RankingCandidate("A", CandidateStatus.MATCHED, 20, Map.of(park, 12)),
                new NeighborhoodRanker.RankingCandidate("B", CandidateStatus.NEEDS_REVIEW, null, Map.of(park, 4)),
                new NeighborhoodRanker.RankingCandidate("C", CandidateStatus.NOT_MATCHED, 50, Map.of(park, 1)));

        var ranking = NeighborhoodRanker.rank(candidates, Set.of(park), List.of(park), Map.of(park, 10));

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
                new NeighborhoodRanker.RankingCandidate("A", matched, Map.of(store, 10, gym, 11)),
                new NeighborhoodRanker.RankingCandidate("B", matched, Map.of(park, 1, store, 11, gym, 1)));

        var result = NeighborhoodRanker.rank(candidates, Set.copyOf(order), order, Map.of(store, 10, gym, 10)).confirmed();

        // 공원을 뺀 뒤 편의점 2/3, 헬스장 1/3. A = (100×2 + 90)/3, B = (90×2 + 100)/3
        assertEquals(List.of("PARK"), result.excludedCriteria());
        assertEquals(List.of(97, 93), scores(result.candidates()));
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
        when(walking.findRoute(any(), any()))
                .thenReturn(Optional.of(new KakaoWalkingClient.WalkingRoute(6 * 60, 400)))
                .thenReturn(Optional.of(new KakaoWalkingClient.WalkingRoute(12 * 60, 800)));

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
        assertEquals(80, unavailable.referenceScore());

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
        verify(walking, times(3)).findRoute(any(), any());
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
