/*
 * 센텀시티역을 기준으로 후보를 조회하고 통근·주택 조건 판정과 순위 결과를 하나의 응답으로 묶습니다.
 * COMMUTE는 통근 후보를 보여주고, FINAL은 주택 조건을 확인한 뒤 확정 순위와 참고 순위를 구분합니다.
 * Commute, rent, and supported facility walking times use external data.
 */
package com.housing.domain.recommendation.service;

import com.housing.domain.recommendation.dto.NeighborhoodRecommendationRequest;
import com.housing.domain.recommendation.dto.NeighborhoodRecommendationRequest.BuildingType;
import com.housing.domain.recommendation.dto.NeighborhoodRecommendationRequest.CommuteConditions;
import com.housing.domain.recommendation.dto.NeighborhoodRecommendationRequest.HousingConditions;
import com.housing.domain.recommendation.dto.NeighborhoodRecommendationRequest.Preference;
import com.housing.domain.recommendation.dto.NeighborhoodRecommendationRequest.PreferenceContext;
import com.housing.domain.recommendation.dto.NeighborhoodRecommendationRequest.Stage;
import com.housing.domain.recommendation.dto.NeighborhoodRecommendationRequest.TransportMode;
import com.housing.domain.recommendation.dto.NeighborhoodRecommendationResponse;
import com.housing.domain.recommendation.dto.NeighborhoodRecommendationResponse.Candidate;
import com.housing.domain.recommendation.dto.NeighborhoodRecommendationResponse.CandidateStatus;
import com.housing.domain.recommendation.dto.NeighborhoodRecommendationResponse.CommuteLookupStatus;
import com.housing.domain.recommendation.dto.NeighborhoodRecommendationResponse.CommuteSummary;
import com.housing.domain.recommendation.dto.NeighborhoodRecommendationResponse.ConditionCheck;
import com.housing.domain.recommendation.dto.NeighborhoodRecommendationResponse.DataSource;
import com.housing.domain.recommendation.dto.NeighborhoodRecommendationResponse.FacilityEvidence;
import com.housing.domain.recommendation.dto.NeighborhoodRecommendationResponse.HousingEstimate;
import com.housing.domain.recommendation.dto.NeighborhoodRecommendationResponse.MajorRoadProximity;
import com.housing.domain.recommendation.dto.NeighborhoodRecommendationResponse.ScoreReason;

import com.housing.domain.recommendation.service.CentumCandidateCatalog.Neighborhood;
import com.housing.domain.recommendation.service.KakaoFacilityClient.Facility;
import com.housing.domain.recommendation.service.KakaoWalkingClient.WalkingRoute;
import com.housing.domain.recommendation.service.MolitRentClient.RentTransaction;
import com.housing.domain.recommendation.service.NeighborhoodRanker.RankedCandidate;
import com.housing.domain.recommendation.service.NeighborhoodRanker.RankingCandidate;
import com.housing.domain.recommendation.service.RouteQuotaCooldown.QuotaExceededException;

import java.io.IOException;
import java.io.InputStream;
import java.time.Duration;
import java.time.Instant;
import java.time.YearMonth;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.EnumMap;
import java.util.HashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.function.Consumer;
import java.util.function.Function;
import java.util.stream.Collectors;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

import static com.housing.domain.recommendation.dto.NeighborhoodRecommendationResponse.CandidateStatus.MATCHED;
import static com.housing.domain.recommendation.dto.NeighborhoodRecommendationResponse.CandidateStatus.NEEDS_REVIEW;
import static com.housing.domain.recommendation.dto.NeighborhoodRecommendationResponse.CandidateStatus.NOT_MATCHED;

@Service
public class NeighborhoodRecommendationService {

    private static final Logger LOGGER = LoggerFactory.getLogger(NeighborhoodRecommendationService.class);
    private static final ZoneId SEOUL = ZoneId.of("Asia/Seoul");
    private static final Duration ROUTE_REUSE_DURATION = Duration.ofMinutes(15);
    private static final Duration ROUTE_FAILURE_REUSE_DURATION = Duration.ofSeconds(15);
    private static final int MAX_REUSABLE_ROUTES = 256;

    private final Map<CommuteKey, CachedRoute> reusableRoutes = new ConcurrentHashMap<>();
    private final Map<String, MajorRoadProximity> majorRoadProximityByRegion = loadMajorRoadProximity(
            NeighborhoodRecommendationService.class.getResourceAsStream("/major-road-proximity.json"));
    private final MolitRentClient rentClient;
    private final KakaoDrivingClient drivingClient;
    private final KakaoTransitClient kakaoTransitClient;
    private final OdsayTransitClient odsayTransitClient;
    private final KakaoFacilityClient facilityClient;
    private final KakaoWalkingClient walkingClient;

    NeighborhoodRecommendationService(MolitRentClient rentClient, KakaoDrivingClient drivingClient,
                                      KakaoTransitClient kakaoTransitClient, OdsayTransitClient odsayTransitClient,
                                      KakaoFacilityClient facilityClient, KakaoWalkingClient walkingClient) {
        this.rentClient = rentClient;
        this.drivingClient = drivingClient;
        this.kakaoTransitClient = kakaoTransitClient;
        this.odsayTransitClient = odsayTransitClient;
        this.facilityClient = facilityClient;
        this.walkingClient = walkingClient;
    }

    public NeighborhoodRecommendationResponse recommend(NeighborhoodRecommendationRequest request) {
        return recommend(request, progress -> {});
    }

    public NeighborhoodRecommendationResponse recommend(NeighborhoodRecommendationRequest request,
                                                         Consumer<FacilityProgress> onFacility) {
        requireSupportedWorkplace(request.commute());
        if (request.analysisId() != null) {
            Instant now = Instant.now();
            reusableRoutes.entrySet().removeIf(entry -> !entry.getValue().expiresAt().isAfter(now));
        }
        Map<String, HousingEstimate> estimates = request.stage() == Stage.FINAL
                ? loadRentEstimates(request.housing()) : Map.of();
        Set<Preference> orderedPreferences = new LinkedHashSet<>(request.preferenceOrder());
        if (request.preferences() != null) {
            request.preferences().stream().sorted().forEach(orderedPreferences::add);
        }
        List<EvaluatedNeighborhood> evaluated = CentumCandidateCatalog.NEIGHBORHOODS.stream()
                .map(neighborhood -> evaluate(request, neighborhood, estimates.get(neighborhood.regionCode()),
                        orderedPreferences, onFacility))
                .toList();

        if (request.stage() == Stage.COMMUTE) {
            List<Candidate> candidates = evaluated.stream()
                    .map(result -> toCandidate(result, null, null))
                    .sorted(candidateOrder())
                    .toList();
            return new NeighborhoodRecommendationResponse(Stage.COMMUTE, candidates, List.of(), List.of());
        }

        // Transaction medians do not include management fees or an individual listing price.
        var ranking = NeighborhoodRanker.rank(evaluated.stream()
                .filter(result -> request.commute().maxCommuteMinutes() == null || result.commute().minutes() != null)
                .map(result -> new RankingCandidate(result.neighborhood().regionCode(), result.status(),
                        result.commute().minutes(), null, result.walkingMinutes()))
                .toList(), request.preferences(), request.preferenceOrder(), request.maxWalkMinutes());
        Map<String, RankedCandidate> confirmed = indexRanks(ranking.confirmed().candidates());
        Map<String, RankedCandidate> reference = indexRanks(ranking.reference().candidates());
        List<Candidate> candidates = evaluated.stream()
                .map(result -> toCandidate(result, confirmed.get(result.neighborhood().regionCode()),
                        reference.get(result.neighborhood().regionCode())))
                .sorted(candidateOrder())
                .toList();

        return new NeighborhoodRecommendationResponse(Stage.FINAL, candidates,
                ranking.confirmed().excludedCriteria(), ranking.reference().excludedCriteria());
    }

    static Map<String, MajorRoadProximity> loadMajorRoadProximity(InputStream source) {
        if (source == null) {
            return Map.of();
        }

        try (source) {
            JsonNode data = new ObjectMapper().readTree(source);
            if (data == null || data.path("distanceMeters").asInt(-1) != 100 || !data.path("candidates").isObject()) {
                LOGGER.warn("Unexpected major road proximity data format");
                return Map.of();
            }

            Map<String, MajorRoadProximity> metrics = new HashMap<>();
            for (var entry : data.path("candidates").properties()) {
                JsonNode near = entry.getValue().path("residentialBuildingsWithin100Meters");
                JsonNode total = entry.getValue().path("totalResidentialBuildings");
                if (!near.isIntegralNumber() || !near.canConvertToInt()
                        || !total.isIntegralNumber() || !total.canConvertToInt()) {
                    continue;
                }

                int nearCount = near.asInt();
                int totalCount = total.asInt();
                if (totalCount > 0 && nearCount >= 0 && nearCount <= totalCount) {
                    metrics.put(entry.getKey(), new MajorRoadProximity(nearCount, totalCount));
                }
            }
            return Map.copyOf(metrics);
        } catch (IOException | JacksonException exception) {
            LOGGER.warn("Major road proximity data could not be read");
            return Map.of();
        }
    }

    private Map<String, HousingEstimate> loadRentEstimates(HousingConditions housing) {
        if (!rentClient.isConfigured()) {
            return Map.of();
        }

        YearMonth month = YearMonth.now(SEOUL).minusMonths(1);
        List<BuildingType> buildingTypes = housing.buildingType() == null
                ? List.of(BuildingType.values()) : List.of(housing.buildingType());
        var byDistrict = CentumCandidateCatalog.NEIGHBORHOODS.stream()
                .collect(Collectors.groupingBy(neighborhood -> neighborhood.regionCode().substring(0, 5)));
        Map<String, HousingEstimate> estimates = new HashMap<>();
        for (var district : byDistrict.entrySet()) {
            try {
                List<RentTransaction> transactions = new ArrayList<>();
                for (BuildingType buildingType : buildingTypes) {
                    transactions.addAll(rentClient.fetch(buildingType, district.getKey(), month));
                }
                var byNeighborhood = NeighborhoodRentAggregator.summarize(transactions, housing.leaseType());
                for (Neighborhood neighborhood : district.getValue()) {
                    HousingEstimate estimate = byNeighborhood.get(neighborhood.name());
                    if (estimate != null) {
                        estimates.put(neighborhood.regionCode(), new HousingEstimate(
                                estimate.medianDepositWon(), estimate.medianMonthlyRentWon(),
                                estimate.transactionCount(), estimate.source(), month));
                    }
                }
            } catch (IOException exception) {
                LOGGER.warn("MOLIT rent lookup failed for district {}", district.getKey());
            } catch (InterruptedException exception) {
                Thread.currentThread().interrupt();
                break;
            }
        }
        return estimates;
    }

    private void requireSupportedWorkplace(CommuteConditions commute) {
        var workplace = CentumCandidateCatalog.WORKPLACE;
        if (workplace.latitude().compareTo(commute.workplaceLatitude()) != 0
                || workplace.longitude().compareTo(commute.workplaceLongitude()) != 0) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "현재 센텀시티역 기준 추천을 지원해요.");
        }
    }

    private EvaluatedNeighborhood evaluate(NeighborhoodRecommendationRequest request, Neighborhood neighborhood,
                                           HousingEstimate estimate, Set<Preference> orderedPreferences,
                                           Consumer<FacilityProgress> onFacility) {
        RouteTiming route = findCommute(neighborhood, request.commute().mode(), request.analysisId());
        DataSource routeSource = route.minutes() == null ? null : DataSource.ROUTE_API;
        var commute = NeighborhoodCommuteEvaluator.evaluate(request.commute(), neighborhood.origin(), route.minutes());
        List<ConditionCheck> checks = new ArrayList<>(commute.checks());
        String lookupExplanation = switch (route.status()) {
            case QUOTA_EXCEEDED -> "경로 API의 조회 한도에 도달해 통근시간을 확인하지 못했어요.";
            case NO_ROUTE -> "선택한 교통수단으로 조회된 통근 경로가 없어요.";
            default -> null;
        };
        if (lookupExplanation != null) {
            checks.replaceAll(check -> "COMMUTE_TIME".equals(check.key())
                    ? new ConditionCheck(check.key(), check.status(), lookupExplanation) : check);
        }
        CandidateStatus status = commute.status();

        if (request.stage() == Stage.FINAL) {
            var housing = request.housing();
            if (estimate == null) {
                checks.add(new ConditionCheck("AREA_RENT_DATA", NEEDS_REVIEW, "이 동네의 해당 유형 실거래 시세를 확인하지 못했어요."));
            } else {
                addMarketComparison(checks, "AREA_DEPOSIT", "보증금", estimate.medianDepositWon(), housing.maxDepositWon());
                addMarketComparison(checks, "AREA_RENT", "월세", estimate.medianMonthlyRentWon(), housing.maxMonthlyRentWon());
            }
            // This flow has district transaction medians but no verified listing facts.
            var housingEvaluation = NeighborhoodHousingEvaluator.evaluate(housing, null);
            checks.addAll(housingEvaluation.checks());
            checks.add(new ConditionCheck("MONTHLY_COST", NEEDS_REVIEW,
                    housing.maxMonthlyCostWon() == null
                            ? "월 지출 상한을 입력하고 개별 매물의 월세와 관리비를 확인해야 해요."
                            : "월 지출 상한 " + housing.maxMonthlyCostWon()
                                    + "원과 비교하려면 개별 매물의 월세와 관리비가 필요해요."));
            status = combineStatus(status, housingEvaluation.status());
        }

        MajorRoadProximity majorRoadProximity = null;
        if (request.stage() == Stage.FINAL && orderedPreferences.contains(Preference.QUIET_AT_NIGHT)) {
            majorRoadProximity = majorRoadProximityByRegion.get(neighborhood.regionCode());
            if (majorRoadProximity == null) {
                checks.add(new ConditionCheck("MAJOR_ROAD_PROXIMITY", NEEDS_REVIEW,
                        "주요 도로 100m 이내 주거 건물 비율은 미확인이에요."));
            }
        }

        Map<Preference, FacilityAccess> facilities = request.stage() == Stage.FINAL && status != NOT_MATCHED
                ? findFacilityAccess(neighborhood, orderedPreferences, request.preferenceContexts(), onFacility) : Map.of();
        return new EvaluatedNeighborhood(neighborhood, status,
                new CommuteSummary(route.minutes(), commute.straightLineDistanceMeters(), route.transfers(),
                        routeSource, route.status()),
                estimate, List.copyOf(checks), facilities, majorRoadProximity);
    }

    private static void addMarketComparison(List<ConditionCheck> checks, String key, String label,
                                            Long median, Long limit) {
        if (median == null || limit == null) {
            return;
        }
        String comparison = median > limit ? "예산 상한보다 높아요." : "예산 상한 이내예요.";
        checks.add(new ConditionCheck(key, NEEDS_REVIEW, "실거래 " + label + " 중앙값은 " + comparison));
    }

    private Map<Preference, FacilityAccess> findFacilityAccess(Neighborhood neighborhood, Set<Preference> preferences,
                                                               Map<Preference, PreferenceContext> preferenceContexts,
                                                               Consumer<FacilityProgress> onFacility) {
        if (preferences.isEmpty()) {
            return Map.of();
        }
        Map<Preference, FacilityAccess> accessByPreference = new EnumMap<>(Preference.class);
        for (Preference preference : preferences) {
            if (Thread.currentThread().isInterrupted()) {
                break;
            }
            try {
                PreferenceContext context = preferenceContexts.get(preference);
                List<Facility> facilities = context == null
                        ? facilityClient.findNearby(neighborhood.origin(), preference)
                        : facilityClient.findNearby(neighborhood.origin(), preference, context);
                FacilityAccess best = null;
                for (Facility facility : facilities) {
                    try {
                        WalkingRoute route = walkingClient.findRoute(neighborhood.origin(), facility.position()).orElse(null);
                        if (route != null && (best == null || route.seconds() < best.route().seconds())) {
                            best = new FacilityAccess(facility, route);
                        }
                    } catch (QuotaExceededException limit) {
                        break;
                    } catch (IOException exception) {
                        LOGGER.warn("Walking route lookup failed for {} in {}", preference, neighborhood.regionCode());
                    }
                }
                // Keep the closest verified location when walking routes are unavailable.
                if (best == null && !facilities.isEmpty()) {
                    best = new FacilityAccess(facilities.get(0), null);
                }
                if (best != null) {
                    accessByPreference.put(preference, best);
                    onFacility.accept(new FacilityProgress(neighborhood.regionCode(), neighborhood.name(),
                            best.toEvidence(preference, false)));
                }
            } catch (IOException exception) {
                LOGGER.warn("Facility lookup failed for {} in {}", preference, neighborhood.regionCode());
            } catch (InterruptedException exception) {
                Thread.currentThread().interrupt();
                break;
            }
        }
        return Map.copyOf(accessByPreference);
    }

    private RouteTiming findCommute(Neighborhood neighborhood, TransportMode mode, UUID analysisId) {
        if (analysisId == null || Thread.currentThread().isInterrupted()) {
            return lookupCommute(neighborhood, mode);
        }
        CommuteKey key = new CommuteKey(analysisId, neighborhood.regionCode(), mode);
        if (reusableRoutes.size() >= MAX_REUSABLE_ROUTES && !reusableRoutes.containsKey(key)) {
            return lookupCommute(neighborhood, mode);
        }
        CachedRoute cached = reusableRoutes.compute(key, (ignored, previous) -> {
            if (previous != null && previous.expiresAt().isAfter(Instant.now())) {
                return previous;
            }
            RouteTiming route = lookupCommute(neighborhood, mode);
            Duration reuse = route.status() == CommuteLookupStatus.AVAILABLE || route.status() == CommuteLookupStatus.NO_ROUTE
                    ? ROUTE_REUSE_DURATION : ROUTE_FAILURE_REUSE_DURATION;
            return new CachedRoute(route, Instant.now().plus(reuse));
        });
        return cached.route();
    }

    private RouteTiming lookupCommute(Neighborhood neighborhood, TransportMode mode) {
        if (Thread.currentThread().isInterrupted()) {
            return RouteTiming.missing(CommuteLookupStatus.UNAVAILABLE);
        }
        try {
            if (mode == TransportMode.CAR) {
                var minutes = drivingClient.findMinutes(neighborhood.origin(), CentumCandidateCatalog.WORKPLACE);
                return minutes.isPresent() ? RouteTiming.available(minutes.getAsInt(), null)
                        : RouteTiming.missing(CommuteLookupStatus.NO_ROUTE);
            }
            return lookupTransit(neighborhood, mode).orElseGet(() -> RouteTiming.missing(CommuteLookupStatus.NO_ROUTE));
        } catch (QuotaExceededException limit) {
            return RouteTiming.missing(CommuteLookupStatus.QUOTA_EXCEEDED);
        } catch (IOException exception) {
            LOGGER.warn("Route lookup failed for mode {} and neighborhood {}", mode, neighborhood.regionCode());
            return RouteTiming.missing(CommuteLookupStatus.UNAVAILABLE);
        } catch (InterruptedException exception) {
            Thread.currentThread().interrupt();
            return RouteTiming.missing(CommuteLookupStatus.UNAVAILABLE);
        }
    }

    private Optional<RouteTiming> lookupTransit(Neighborhood neighborhood, TransportMode mode)
            throws IOException, InterruptedException {
        try {
            return kakaoTransitClient.findRoute(neighborhood.origin(), CentumCandidateCatalog.WORKPLACE, mode)
                    .map(route -> RouteTiming.available(route.minutes(), route.transfers()));
        } catch (IOException kakaoFailure) {
            try {
                return odsayTransitClient.findRoute(neighborhood.origin(), CentumCandidateCatalog.WORKPLACE, mode)
                        .map(route -> RouteTiming.available(route.minutes(), route.transfers()));
            } catch (IOException odsayFailure) {
                throw kakaoFailure instanceof QuotaExceededException ? kakaoFailure : odsayFailure;
            }
        }
    }

    private static CandidateStatus combineStatus(CandidateStatus commute, CandidateStatus housing) {
        if (commute == NOT_MATCHED || housing == NOT_MATCHED) {
            return NOT_MATCHED;
        }
        if (commute == NEEDS_REVIEW || housing == NEEDS_REVIEW) {
            return NEEDS_REVIEW;
        }
        return MATCHED;
    }

    private static Map<String, RankedCandidate> indexRanks(List<RankedCandidate> candidates) {
        return candidates.stream().collect(Collectors.toMap(RankedCandidate::regionCode, Function.identity()));
    }

    private static Candidate toCandidate(EvaluatedNeighborhood result, RankedCandidate confirmed, RankedCandidate reference) {
        Neighborhood neighborhood = result.neighborhood();
        RankedCandidate ranking = confirmed != null ? confirmed : reference;
        List<ScoreReason> reasons = ranking == null ? List.of() : ranking.reasons();
        Set<String> scoredCriteria = reasons.stream().map(ScoreReason::criterion).collect(Collectors.toSet());
        List<FacilityEvidence> facilities = result.facilities().entrySet().stream()
                .sorted(Map.Entry.comparingByKey())
                .map(entry -> entry.getValue().toEvidence(entry.getKey(), scoredCriteria.contains(entry.getKey().name())))
                .toList();

        return new Candidate(neighborhood.regionCode(), neighborhood.name(),
                neighborhood.origin().latitude(), neighborhood.origin().longitude(), result.status(),
                confirmed == null ? null : confirmed.rank(), confirmed == null ? null : confirmed.totalScore(),
                reference == null ? null : reference.rank(), reference == null ? null : reference.totalScore(),
                result.commute(), result.housing(), result.checks(), reasons, facilities, result.majorRoadProximity());
    }

    private static Comparator<Candidate> candidateOrder() {
        Comparator<Integer> ascending = Comparator.nullsLast(Comparator.naturalOrder());
        return Comparator.comparing(Candidate::status)
                .thenComparing(Candidate::rank, ascending)
                .thenComparing(Candidate::referenceRank, ascending)
                .thenComparing(candidate -> candidate.commute().minutes(), ascending)
                .thenComparing(candidate -> candidate.commute().straightLineDistanceMeters(), ascending)
                .thenComparing(Candidate::regionCode);
    }

    private record CommuteKey(UUID analysisId, String regionCode, TransportMode mode) {
    }

    private record CachedRoute(RouteTiming route, Instant expiresAt) {
    }

    private record RouteTiming(Integer minutes, Integer transfers, CommuteLookupStatus status) {
        static RouteTiming available(int minutes, Integer transfers) {
            return new RouteTiming(minutes, transfers, CommuteLookupStatus.AVAILABLE);
        }

        static RouteTiming missing(CommuteLookupStatus status) {
            return new RouteTiming(null, null, status);
        }
    }

    // The final recommendation provides the authoritative includedInScore value.
    public record FacilityProgress(String regionCode, String neighborhood, FacilityEvidence facility) {
    }

    private record FacilityAccess(Facility facility, WalkingRoute route) {
        FacilityEvidence toEvidence(Preference preference, boolean includedInScore) {
            return new FacilityEvidence(preference, facility.name(), facility.position().latitude(),
                    facility.position().longitude(), walkingMinutes(), includedInScore);
        }

        Integer walkingMinutes() {
            return route == null ? null : route.minutes();
        }
    }

    private record EvaluatedNeighborhood(Neighborhood neighborhood, CandidateStatus status,
                                         CommuteSummary commute, HousingEstimate housing,
                                         List<ConditionCheck> checks, Map<Preference, FacilityAccess> facilities,
                                         MajorRoadProximity majorRoadProximity) {
        Map<Preference, Integer> walkingMinutes() {
            Map<Preference, Integer> minutes = new EnumMap<>(Preference.class);
            facilities.forEach((preference, access) -> {
                Integer walkingMinutes = access.walkingMinutes();
                if (walkingMinutes != null) {
                    minutes.put(preference, walkingMinutes);
                }
            });
            return minutes;
        }
    }
}
