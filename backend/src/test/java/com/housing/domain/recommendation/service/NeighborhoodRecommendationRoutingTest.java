package com.housing.domain.recommendation.service;

import com.housing.domain.recommendation.dto.NeighborhoodRecommendationRequest;
import com.housing.domain.recommendation.dto.NeighborhoodRecommendationRequest.CommuteConditions;
import com.housing.domain.recommendation.dto.NeighborhoodRecommendationRequest.HousingConditions;
import com.housing.domain.recommendation.dto.NeighborhoodRecommendationRequest.LeaseType;
import com.housing.domain.recommendation.dto.NeighborhoodRecommendationRequest.Preference;
import com.housing.domain.recommendation.dto.NeighborhoodRecommendationRequest.Stage;
import com.housing.domain.recommendation.dto.NeighborhoodRecommendationRequest.TransportMode;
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
    void usesRankSumAndOnlyBreaksScoreTiesWithWalkingWithinTheLimit() {
        var needsReview = CandidateStatus.NEEDS_REVIEW;
        var park = Preference.PARK;
        var store = Preference.CONVENIENCE_STORE;
        var gym = Preference.GYM;
        var order = List.of(park, store, gym);
        var limits = Map.of(park, 10, store, 10, gym, 10);
        var candidates = List.of(
                new NeighborhoodRanker.RankingCandidate("A", needsReview, Map.of(park, 10, store, 11, gym, 20)),
                new NeighborhoodRanker.RankingCandidate("B", needsReview, Map.of(park, 11, store, 4, gym, 4)),
                new NeighborhoodRanker.RankingCandidate("C", needsReview, Map.of(park, 4, store, 11, gym, 11)),
                new NeighborhoodRanker.RankingCandidate("D", needsReview, Map.of(park, 1, store, 1, gym, 11)));

        var ranked = NeighborhoodRanker.rank(candidates, Set.copyOf(order), order, limits).reference().candidates();

        assertEquals(List.of("D", "B", "C", "A"),
                ranked.stream().map(NeighborhoodRanker.RankedCandidate::regionCode).toList());
        assertEquals(List.of(83, 50, 50, 50),
                ranked.stream().map(NeighborhoodRanker.RankedCandidate::totalScore).toList());
        assertEquals(List.of(1, 2, 2, 4),
                ranked.stream().map(NeighborhoodRanker.RankedCandidate::rank).toList());
    }

    @Test
    void compactsWeightsAfterExcludingAnUnmeasuredCriterion() {
        var needsReview = CandidateStatus.NEEDS_REVIEW;
        var park = Preference.PARK;
        var store = Preference.CONVENIENCE_STORE;
        var gym = Preference.GYM;
        var order = List.of(park, store, gym);
        var candidates = List.of(
                new NeighborhoodRanker.RankingCandidate("A", needsReview, Map.of(store, 10, gym, 11)),
                new NeighborhoodRanker.RankingCandidate("B", needsReview, Map.of(park, 1, store, 11, gym, 1)));

        var result = NeighborhoodRanker.rank(candidates, Set.copyOf(order), order, Map.of(store, 10, gym, 10)).reference();

        assertEquals(List.of("PARK"), result.excludedCriteria());
        assertEquals(List.of(67, 33),
                result.candidates().stream().map(NeighborhoodRanker.RankedCandidate::totalScore).toList());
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
