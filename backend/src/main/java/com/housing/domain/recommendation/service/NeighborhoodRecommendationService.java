/*
 * 센텀시티역을 기준으로 후보를 조회하고 통근·주택 조건 판정과 순위 결과를 하나의 응답으로 묶습니다.
 * COMMUTE는 통근 후보를 보여주고, FINAL은 통근 결과로 순위 대상과 참고 후보를 나눈 뒤 생활환경 선호로 순위를 매깁니다.
 * 주택 조건(시세·개별 매물 조건)은 동네 상태와 점수에 영향을 주지 않는 참고 정보로만 전달합니다.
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
import com.housing.domain.recommendation.dto.NeighborhoodRecommendationResponse.CandidateCatalog;
import com.housing.domain.recommendation.dto.NeighborhoodRecommendationResponse.CandidateLocation;
import com.housing.domain.recommendation.dto.NeighborhoodRecommendationResponse.CandidateStatus;
import com.housing.domain.recommendation.dto.NeighborhoodRecommendationResponse.CommuteLookupStatus;
import com.housing.domain.recommendation.dto.NeighborhoodRecommendationResponse.CommuteSummary;
import com.housing.domain.recommendation.dto.NeighborhoodRecommendationResponse.ConditionCheck;
import com.housing.domain.recommendation.dto.NeighborhoodRecommendationResponse.DataSource;
import com.housing.domain.recommendation.dto.NeighborhoodRecommendationResponse.DistrictRentReference;
import com.housing.domain.recommendation.dto.NeighborhoodRecommendationResponse.FacilityEvidence;
import com.housing.domain.recommendation.dto.NeighborhoodRecommendationResponse.HousingEstimate;
import com.housing.domain.recommendation.dto.NeighborhoodRecommendationResponse.MajorRoadProximity;
import com.housing.domain.recommendation.dto.NeighborhoodRecommendationResponse.NightWalkReference;
import com.housing.domain.recommendation.dto.NeighborhoodRecommendationResponse.ScoreReason;
import com.housing.domain.recommendation.dto.NeighborhoodRecommendationResponse.WalkingEvidence;

import com.housing.domain.recommendation.service.CentumCandidateCatalog.Neighborhood;
import com.housing.domain.recommendation.service.CentumCandidateCatalog.Point;
import com.housing.domain.recommendation.service.KakaoFacilityClient.Facility;
import com.housing.domain.recommendation.service.KakaoWalkingClient.WalkingRoute;
import com.housing.domain.recommendation.service.MolitRentClient.RentTransaction;
import com.housing.domain.recommendation.service.NeighborhoodRanker.AreaScore;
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
import java.util.Locale;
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

import static com.housing.domain.recommendation.dto.NeighborhoodRecommendationResponse.CandidateStatus.NEEDS_REVIEW;
import static com.housing.domain.recommendation.dto.NeighborhoodRecommendationResponse.CandidateStatus.NOT_MATCHED;

@Service
public class NeighborhoodRecommendationService {

    private static final Logger LOGGER = LoggerFactory.getLogger(NeighborhoodRecommendationService.class);
    private static final ZoneId SEOUL = ZoneId.of("Asia/Seoul");
    static final int RENT_BASE_MONTHS = 3;
    static final int RENT_EXTENDED_MONTHS = 6;
    static final int MIN_RENT_SAMPLE = 10;
    private static final Duration ROUTE_REUSE_DURATION = Duration.ofMinutes(15);
    private static final Duration ROUTE_FAILURE_REUSE_DURATION = Duration.ofSeconds(15);
    private static final int MAX_REUSABLE_ROUTES = 256;
    private static final int MAX_REGIONAL_DETAILS = 5;
    private static final int MAX_REGIONAL_TRANSIT_LOOKUPS = 10;
    private final RegionalCandidateCatalog regionalCatalog = loadRegionalCandidates();

    private static RegionalCandidateCatalog loadRegionalCandidates() {
        try (InputStream source = NeighborhoodRecommendationService.class.getResourceAsStream("/regional-candidates.json")) {
            return RegionalCandidateCatalog.load(new ObjectMapper(), source);
        } catch (IOException exception) {
            throw new IllegalStateException("Could not load regional candidates", exception);
        }
    }

    private final Map<CommuteKey, CachedRoute> reusableRoutes = new ConcurrentHashMap<>();
    private final Map<String, MajorRoadProximity> majorRoadProximityByRegion = loadMajorRoadProximity(
            NeighborhoodRecommendationService.class.getResourceAsStream("/major-road-proximity.json"));
    private final Map<String, NeighborhoodComfort> comfortByRegion = loadNeighborhoodComfort(
            NeighborhoodRecommendationService.class.getResourceAsStream("/neighborhood-comfort.json"));
    // 전국 보안등·CCTV 표준데이터 좌표입니다. 밤길 확인 참고값에만 쓰고 순위 점수에는 넣지 않습니다.
    private final NightWalkPoints nightWalkPoints = NightWalkPoints.loadResource("/night-walk-points.tsv.gz");
    private final MolitRentClient rentClient;
    private final KakaoDrivingClient drivingClient;
    private final KakaoTransitClient kakaoTransitClient;
    private final OdsayTransitClient odsayTransitClient;
    private final KakaoFacilityClient facilityClient;
    private final KakaoWalkingClient walkingClient;
    private final BusanBusStopClient busStops;
    private final ResidentialWalkingSampler residentialWalking;

    NeighborhoodRecommendationService(MolitRentClient rentClient, KakaoDrivingClient drivingClient,
                                      KakaoTransitClient kakaoTransitClient, OdsayTransitClient odsayTransitClient,
                                      KakaoFacilityClient facilityClient, KakaoWalkingClient walkingClient,
                                      BusanBusStopClient busStops, ResidentialWalkingSampler residentialWalking) {
        this.rentClient = rentClient;
        this.drivingClient = drivingClient;
        this.kakaoTransitClient = kakaoTransitClient;
        this.odsayTransitClient = odsayTransitClient;
        this.facilityClient = facilityClient;
        this.walkingClient = walkingClient;
        this.busStops = busStops;
        this.residentialWalking = residentialWalking;
    }

    /** 통근 조회 전 미리보기 지도에 쓸 후보 동네와 근무지 위치입니다. 추천 계산과 같은 목록을 씁니다. */
    public CandidateCatalog candidateCatalog() {
        var workplace = CentumCandidateCatalog.WORKPLACE;
        return new CandidateCatalog(
                new CandidateLocation(null, "센텀시티역", workplace.latitude(), workplace.longitude()),
                CentumCandidateCatalog.NEIGHBORHOODS.stream()
                        .map(neighborhood -> new CandidateLocation(neighborhood.regionCode(), neighborhood.name(),
                                neighborhood.origin().latitude(), neighborhood.origin().longitude()))
                        .toList());
    }

    public Map<String, String> searchProvinces() {
        Map<String, String> provinces = new java.util.TreeMap<>();
        for (Neighborhood candidate : regionalCatalog.candidatesFor("ALL")) {
            provinces.put(candidate.regionCode().substring(0, 2), candidate.province());
        }
        return provinces;
    }

    public Map<String, String> searchDistricts(String provinceCode) {
        if (!provinceCode.matches("[0-9]{2}")) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "시·도 코드는 숫자 두 자리여야 해요.");
        }
        Map<String, String> districts = new java.util.TreeMap<>();
        for (Neighborhood candidate : regionalCatalog.candidatesFor(provinceCode)) {
            districts.put(candidate.regionCode().substring(0, 5), candidate.district());
        }
        return districts;
    }

    public NeighborhoodRecommendationResponse recommend(NeighborhoodRecommendationRequest request) {
        return recommend(request, progress -> {});
    }

    public NeighborhoodRecommendationResponse recommend(NeighborhoodRecommendationRequest request,
                                                         Consumer<FacilityProgress> onFacility) {
        var commute = request.commute();
        List<Neighborhood> neighborhoods = selectNeighborhoods(commute);
        if (request.analysisId() != null) {
            Instant now = Instant.now();
            reusableRoutes.entrySet().removeIf(entry -> !entry.getValue().expiresAt().isAfter(now));
        }
        Set<Preference> orderedPreferences = new LinkedHashSet<>(request.preferenceOrder());
        if (request.preferences() != null) {
            request.preferences().stream().sorted().forEach(orderedPreferences::add);
        }
        if (orderedPreferences.size() > 10) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "생활환경 선호는 최대 10개까지 비교할 수 있어요.");
        }
        List<CommuteCandidate> checkedCandidates = checkCommutes(request, neighborhoods);
        List<Neighborhood> displayedNeighborhoods = checkedCandidates.stream().map(CommuteCandidate::neighborhood).toList();
        Map<String, HousingEstimate> estimates = request.stage() == Stage.FINAL
                ? loadRentEstimates(request.housing(), displayedNeighborhoods) : Map.of();
        String busRouteNumber = orderedPreferences.contains(Preference.BUS_STOP) && request.stage() == Stage.FINAL
                ? request.busRouteNumber() : null;
        boolean includesBusan = displayedNeighborhoods.stream().anyMatch(neighborhood -> neighborhood.regionCode().startsWith("26"));
        Set<String> busRouteStopIds = busRouteNumber == null || !includesBusan ? Set.of() : busStops.findRouteStopIds(busRouteNumber);
        List<EvaluatedNeighborhood> evaluated = checkedCandidates.stream()
                .map(candidate -> evaluate(request, candidate, estimates.get(candidate.neighborhood().regionCode()),
                        orderedPreferences, busRouteNumber, busRouteStopIds, onFacility))
                .toList();

        if (request.stage() == Stage.COMMUTE) {
            List<Candidate> candidates = evaluated.stream()
                    .map(result -> toCandidate(result, null, null, nightWalkReference(result.neighborhood()),
                            candidateName(result.neighborhood(), evaluated)))
                    .sorted(candidateOrder())
                    .toList();
            return new NeighborhoodRecommendationResponse(Stage.COMMUTE, candidates, List.of(), List.of());
        }

        Map<String, Map<Preference, WalkingEvidence>> walkingEvidence = new HashMap<>();
        Map<String, Map<Preference, NeighborhoodRanker.Coverage>> coverage = measureCoverage(
                request, orderedPreferences, evaluated, busRouteNumber, busRouteStopIds, walkingEvidence);
        var ranking = NeighborhoodRanker.rank(evaluated.stream()
                .map(result -> new RankingCandidate(result.neighborhood().regionCode(), result.status(),
                        result.commute().minutes(), coverage.getOrDefault(result.neighborhood().regionCode(), Map.of()),
                        areaScores(result, orderedPreferences)))
                .toList(), orderedPreferences, request.preferenceOrder());
        Map<String, RankedCandidate> confirmed = indexRanks(ranking.confirmed().candidates());
        Map<String, RankedCandidate> reference = indexRanks(ranking.reference().candidates());
        List<Candidate> candidates = evaluated.stream()
                .map(result -> toCandidate(result, confirmed.get(result.neighborhood().regionCode()),
                        reference.get(result.neighborhood().regionCode()), nightWalkReference(result.neighborhood()),
                        candidateName(result.neighborhood(), evaluated)))
                .sorted(candidateOrder())
                .toList();

        return new NeighborhoodRecommendationResponse(Stage.FINAL, candidates,
                ranking.confirmed().excludedCriteria(), ranking.reference().excludedCriteria(), walkingEvidence);
    }

    private Map<String, Map<Preference, NeighborhoodRanker.Coverage>> measureCoverage(
            NeighborhoodRecommendationRequest request, Set<Preference> preferences,
            List<EvaluatedNeighborhood> candidates, String busRouteNumber, Set<String> busRouteStopIds,
            Map<String, Map<Preference, WalkingEvidence>> walkingEvidence) {
        var eligible = candidates.stream().filter(candidate -> candidate.status() != NOT_MATCHED)
                .map(candidate -> candidate.neighborhood().regionCode()).toList();
        if (eligible.isEmpty() || preferences.stream().noneMatch(
                preference -> residentialWalking.supports(preference, request.preferenceContexts().get(preference)))) {
            return Map.of();
        }

        Map<String, List<ResidentialWalkingSampler.Sample>> regional;
        try {
            regional = request.commute().searchAreaCode() == null
                    ? Map.of() : residentialWalking.prepareRegionalSamples(eligible);
        } catch (InterruptedException exception) {
            Thread.currentThread().interrupt();
            return Map.of();
        }
        if (request.commute().searchAreaCode() != null) {
            eligible = eligible.stream().filter(code -> residentialWalking.hasSamples(code) || regional.containsKey(code)).toList();
        }
        Map<String, Map<Preference, NeighborhoodRanker.Coverage>> coverage = new HashMap<>();
        var budget = new ResidentialWalkingSampler.QueryBudget();
        for (Preference preference : preferences) {
            var context = request.preferenceContexts().get(preference);
            if (eligible.isEmpty() || !residentialWalking.supports(preference, context)) continue;
            try {
                String route = preference == Preference.BUS_STOP ? busRouteNumber : null;
                var observations = regional.isEmpty()
                        ? residentialWalking.measure(eligible, 10, preference, context, route, busRouteStopIds, budget)
                        : residentialWalking.measure(eligible, 10, preference, context, route, busRouteStopIds, budget, regional);
                var groups = observations.stream().collect(Collectors.groupingBy(ResidentialWalkingSampler.Observation::regionCode));
                int target = NeighborhoodRanker.targetMinutes(preference, request.maxWalkMinutes());
                groups.forEach((region, points) -> {
                    var result = NeighborhoodRanker.summarize(points, target);
                    coverage.computeIfAbsent(region, ignored -> new EnumMap<>(Preference.class)).put(preference, result);
                    boolean quotaExceeded = points.stream().anyMatch(point ->
                            point.status() == ResidentialWalkingSampler.Status.QUOTA_EXCEEDED);
                    boolean budgetExhausted = points.stream().anyMatch(point ->
                            point.status() == ResidentialWalkingSampler.Status.BUDGET_EXHAUSTED);
                    walkingEvidence.computeIfAbsent(region, ignored -> new EnumMap<>(Preference.class))
                            .put(preference, new WalkingEvidence(result.total(), result.measured(),
                                    quotaExceeded, budgetExhausted));
                });
            } catch (InterruptedException exception) {
                Thread.currentThread().interrupt();
                break;
            }
        }
        return coverage;
    }

    private Map<Preference, AreaScore> areaScores(EvaluatedNeighborhood result, Set<Preference> selected) {
        Map<Preference, AreaScore> scores = new EnumMap<>(Preference.class);
        var road = result.majorRoadProximity();
        if (selected.contains(Preference.AWAY_FROM_MAJOR_ROADS) && road != null) {
            int outside = road.totalResidentialBuildings() - road.residentialBuildingsWithin100Meters();
            double percent = 100.0 * outside / road.totalResidentialBuildings();
            scores.put(Preference.AWAY_FROM_MAJOR_ROADS, new AreaScore(percent, String.format(Locale.ROOT,
                    "주요 도로에서 100m 넘게 떨어진 주거 건물 %.1f%% (%d/%d동)",
                    percent, outside, road.totalResidentialBuildings())));
        }
        var comfort = comfortByRegion.get(result.neighborhood().regionCode());
        if (selected.contains(Preference.GREEN_SURROUNDINGS) && comfort != null) {
            scores.put(Preference.GREEN_SURROUNDINGS, new AreaScore(comfort.greenPercent(), String.format(Locale.ROOT,
                    "주거지 표본 10곳 반경 300m 안 녹지 %.1f%% (건물 수 가중 평균, ESA WorldCover 2021)",
                    comfort.greenPercent())));
        }
        return scores;
    }

    static Map<String, NeighborhoodComfort> loadNeighborhoodComfort(InputStream source) {
        if (source == null) return Map.of();
        try (source) {
            JsonNode root = new ObjectMapper().readTree(source);
            if (root == null || root.path("radiusMeters").asInt(-1) != 300
                    || root.path("sampleSizePerNeighborhood").asInt(-1) != 10
                    || !root.path("candidates").isObject()) return Map.of();
            Map<String, NeighborhoodComfort> values = new HashMap<>();
            for (var entry : root.path("candidates").properties()) {
                JsonNode green = entry.getValue().path("greenPercent");
                JsonNode pubs = entry.getValue().path("pubsPerResidentialPoint");
                if (!green.isNumber()) continue;
                double greenPercent = green.asDouble();
                if (!(greenPercent >= 0 && greenPercent <= 100)) continue;
                double pubsPerPoint = pubs.asDouble(Double.NaN);
                Double verifiedPubsPerPoint = pubs.isNumber() && Double.isFinite(pubsPerPoint) && pubsPerPoint >= 0
                        ? pubsPerPoint : null;
                values.put(entry.getKey(), new NeighborhoodComfort(greenPercent, verifiedPubsPerPoint));
            }
            return Map.copyOf(values);
        } catch (IOException | JacksonException exception) {
            LOGGER.warn("Could not load neighborhood comfort metrics");
            return Map.of();
        }
    }

    record NeighborhoodComfort(double greenPercent, Double pubsPerResidentialPoint) {}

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

    private Map<String, HousingEstimate> loadRentEstimates(HousingConditions housing, List<Neighborhood> neighborhoods) {
        if (!rentClient.isConfigured()) {
            return Map.of();
        }

        // 신고 기한(계약 후 30일) 때문에 전월 자료가 덜 들어왔을 수 있어 최근 3개월을 묶어 봅니다.
        // 동네 표본이 MIN_RENT_SAMPLE건보다 적으면 6개월로 넓히고, 그래도 적으면 중앙값을 내지 않습니다.
        YearMonth latest = YearMonth.now(SEOUL).minusMonths(1);
        List<BuildingType> buildingTypes = housing.buildingType() == null
                ? List.of(BuildingType.values()) : List.of(housing.buildingType());
        var byDistrict = neighborhoods.stream()
                .collect(Collectors.groupingBy(neighborhood -> neighborhood.regionCode().substring(0, 5)));
        Map<String, HousingEstimate> estimates = new HashMap<>();
        for (var district : byDistrict.entrySet()) {
            try {
                List<RentTransaction> transactions = new ArrayList<>();
                for (int offset = 0; offset < RENT_BASE_MONTHS; offset++) {
                    for (BuildingType buildingType : buildingTypes) {
                        transactions.addAll(fetchRentMonth(buildingType, district.getKey(), latest.minusMonths(offset)));
                    }
                }
                Map<String, HousingEstimate> byNeighborhood =
                        NeighborhoodRentAggregator.summarize(transactions, housing.leaseType());
                int months = RENT_BASE_MONTHS;
                boolean sparse = false;
                for (Neighborhood neighborhood : district.getValue()) {
                    sparse |= transactionCount(byNeighborhood.get(neighborhood.name())) < MIN_RENT_SAMPLE;
                }
                if (sparse) {
                    for (int offset = RENT_BASE_MONTHS; offset < RENT_EXTENDED_MONTHS; offset++) {
                        for (BuildingType buildingType : buildingTypes) {
                            transactions.addAll(fetchRentMonth(buildingType, district.getKey(), latest.minusMonths(offset)));
                        }
                    }
                    byNeighborhood = NeighborhoodRentAggregator.summarize(transactions, housing.leaseType());
                    months = RENT_EXTENDED_MONTHS;
                }
                YearMonth first = latest.minusMonths(months - 1L);
                DistrictRentReference districtReference = districtReference(
                        NeighborhoodRentAggregator.summarizeDistrict(transactions, housing.leaseType()),
                        district.getValue());
                for (Neighborhood neighborhood : district.getValue()) {
                    HousingEstimate estimate = byNeighborhood.get(neighborhood.name());
                    if (estimate == null) {
                        // 동네 거래가 없어도 같은 시·군·구 시세가 있으면 참고값으로 함께 보냅니다.
                        if (districtReference != null) {
                            estimates.put(neighborhood.regionCode(), new HousingEstimate(null, null, 0,
                                    DataSource.RENTAL_TRANSACTIONS, latest, first, districtReference));
                        }
                        continue;
                    }
                    boolean enough = estimate.transactionCount() >= MIN_RENT_SAMPLE;
                    estimates.put(neighborhood.regionCode(), new HousingEstimate(
                            enough ? estimate.medianDepositWon() : null,
                            enough ? estimate.medianMonthlyRentWon() : null,
                            estimate.transactionCount(), estimate.source(), latest, first,
                            enough ? null : districtReference));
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

    // 전남광주통합특별시(2026-07 출범) 시·군·구의 통합 전 코드입니다. 실거래가 신고는 2026-06까지 옛 코드로 조회됩니다.
    private static final YearMonth JEONNAM_GWANGJU_MERGER = YearMonth.of(2026, 7);
    private static final Map<String, String> PRE_MERGER_DISTRICT_CODES = Map.ofEntries(
            Map.entry("12110", "46110"), Map.entry("12130", "46130"), Map.entry("12150", "46150"),
            Map.entry("12170", "46170"), Map.entry("12190", "46230"),
            Map.entry("12210", "29110"), Map.entry("12240", "29140"), Map.entry("12270", "29155"),
            Map.entry("12300", "29170"), Map.entry("12330", "29200"),
            Map.entry("12710", "46710"), Map.entry("12720", "46720"), Map.entry("12730", "46730"),
            Map.entry("12740", "46770"), Map.entry("12750", "46780"), Map.entry("12760", "46790"),
            Map.entry("12770", "46800"), Map.entry("12780", "46810"), Map.entry("12790", "46820"),
            Map.entry("12800", "46830"), Map.entry("12810", "46840"), Map.entry("12820", "46860"),
            Map.entry("12830", "46870"), Map.entry("12840", "46880"), Map.entry("12850", "46890"),
            Map.entry("12860", "46900"), Map.entry("12870", "46910"));

    /**
     * 새 시·군·구 코드로 먼저 조회합니다. 통합 전 신고분이 옛 코드에만 남아 있는 달이 있을 수 있어,
     * 새 코드 결과가 0건이고 옛 코드가 있으면 옛 코드로 한 번 더 조회합니다(두 결과를 합치지 않아 중복이 없습니다).
     */
    private List<RentTransaction> fetchRentMonth(BuildingType buildingType, String districtCode, YearMonth month)
            throws IOException, InterruptedException {
        List<RentTransaction> transactions = rentClient.fetch(buildingType, districtCode, month);
        String previousCode = PRE_MERGER_DISTRICT_CODES.get(districtCode);
        if (transactions.isEmpty() && previousCode != null && month.isBefore(JEONNAM_GWANGJU_MERGER)) {
            return rentClient.fetch(buildingType, previousCode, month);
        }
        return transactions;
    }

    private static DistrictRentReference districtReference(HousingEstimate district, List<Neighborhood> neighborhoods) {
        if (district == null) return null;
        String name = neighborhoods.stream().map(Neighborhood::district).filter(java.util.Objects::nonNull)
                .findFirst().orElse("같은 구");
        boolean enough = district.transactionCount() >= MIN_RENT_SAMPLE;
        return new DistrictRentReference(name, enough ? district.medianDepositWon() : null,
                enough ? district.medianMonthlyRentWon() : null, district.transactionCount());
    }

    private static String period(HousingEstimate estimate) {
        YearMonth first = estimate.firstTransactionMonth();
        return first == null || first.equals(estimate.transactionMonth())
                ? estimate.transactionMonth().toString()
                : first + "~" + estimate.transactionMonth();
    }

    private static int transactionCount(HousingEstimate estimate) {
        return estimate == null ? 0 : estimate.transactionCount();
    }

    private List<Neighborhood> selectNeighborhoods(CommuteConditions commute) {
        String areaCode = commute.searchAreaCode();
        if (areaCode == null) {
            requireSupportedWorkplace(commute);
            return regionalCatalog.candidatesFor(null);
        }
        List<Neighborhood> inScope = regionalCatalog.candidatesFor(areaCode);
        if (inScope.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "지원하는 법정 지역 코드를 선택해 주세요.");
        }

        Integer distanceLimit = commute.maxStraightLineDistanceMeters();
        return inScope.stream()
                .map(candidate -> new CandidateDistance(candidate,
                        NeighborhoodCommuteEvaluator.straightLineDistanceMeters(candidate.origin(), commute)))
                .filter(candidate -> distanceLimit == null || candidate.meters() <= distanceLimit)
                .sorted(Comparator.comparingInt(CandidateDistance::meters)
                        .thenComparing(candidate -> candidate.neighborhood().regionCode()))
                .limit(commute.mode() == TransportMode.CAR ? MAX_REGIONAL_DETAILS : MAX_REGIONAL_TRANSIT_LOOKUPS)
                .map(CandidateDistance::neighborhood)
                .toList();
    }

    private record CandidateDistance(Neighborhood neighborhood, int meters) {
    }

    private List<CommuteCandidate> checkCommutes(NeighborhoodRecommendationRequest request,
                                                  List<Neighborhood> neighborhoods) {
        CommuteConditions conditions = request.commute();
        Point destination = new Point(conditions.workplaceLatitude(), conditions.workplaceLongitude());
        var candidates = neighborhoods.stream().map(neighborhood -> {
            RouteTiming route = findCommute(neighborhood, destination, conditions.mode(), request.analysisId());
            var evaluation = NeighborhoodCommuteEvaluator.evaluate(conditions, neighborhood.origin(),
                    route.minutes(), route.status());
            return new CommuteCandidate(neighborhood, route, evaluation);
        });
        if (conditions.searchAreaCode() != null && conditions.mode() != TransportMode.CAR) {
            // Use confirmed commute results before spending facility and rent calls.
            candidates = candidates.sorted(Comparator
                    .comparing((CommuteCandidate candidate) -> candidate.evaluation().status())
                    .thenComparing(candidate -> candidate.route().minutes(), Comparator.nullsLast(Comparator.naturalOrder()))
                    .thenComparingInt(candidate -> candidate.evaluation().straightLineDistanceMeters())
                    .thenComparing(candidate -> candidate.neighborhood().regionCode()))
                    .limit(MAX_REGIONAL_DETAILS);
        }
        return candidates.toList();
    }

    private record CommuteCandidate(Neighborhood neighborhood, RouteTiming route,
                                    NeighborhoodCommuteEvaluator.Evaluation evaluation) {
    }

    private void requireSupportedWorkplace(CommuteConditions commute) {
        var workplace = CentumCandidateCatalog.WORKPLACE;
        if (workplace.latitude().compareTo(commute.workplaceLatitude()) != 0
                || workplace.longitude().compareTo(commute.workplaceLongitude()) != 0) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "현재 센텀시티역 기준 추천을 지원해요.");
        }
    }

    private EvaluatedNeighborhood evaluate(NeighborhoodRecommendationRequest request, CommuteCandidate candidate,
                                           HousingEstimate estimate, Set<Preference> orderedPreferences,
                                           String busRouteNumber, Set<String> busRouteStopIds,
                                           Consumer<FacilityProgress> onFacility) {
        Neighborhood neighborhood = candidate.neighborhood();
        RouteTiming route = candidate.route();
        DataSource routeSource = route.minutes() == null ? null : DataSource.ROUTE_API;
        var commute = candidate.evaluation();
        List<ConditionCheck> checks = new ArrayList<>(commute.checks());
        String lookupExplanation = switch (route.status()) {
            case QUOTA_EXCEEDED -> "경로 API의 조회 한도에 도달해 통근시간을 확인하지 못했어요. 잠시 후 다시 조회해 주세요.";
            case UNAVAILABLE -> "경로 API 응답을 받지 못해 통근시간을 확인하지 못했어요. 잠시 후 다시 조회해 주세요.";
            default -> null;
        };
        if (lookupExplanation != null) {
            checks.replaceAll(check -> "COMMUTE_TIME".equals(check.key())
                    ? new ConditionCheck(check.key(), check.status(), lookupExplanation) : check);
        }
        // 동네 상태는 통근 결과로만 정합니다.
        CandidateStatus status = commute.status();

        if (request.stage() == Stage.FINAL) {
            // 아래 주택 조건 확인 항목은 모두 참고용이며 status를 바꾸지 않습니다.
            var housing = request.housing();
            if (estimate == null) {
                checks.add(new ConditionCheck("AREA_RENT_DATA", NEEDS_REVIEW, "이 동네의 해당 유형 실거래 시세를 확인하지 못했어요."));
            } else if (estimate.transactionCount() == 0) {
                checks.add(new ConditionCheck("AREA_RENT_DATA", NEEDS_REVIEW, "최근 " + RENT_EXTENDED_MONTHS
                        + "개월 동안 이 동네의 해당 유형 실거래가 없어요. 같은 시·군·구 시세를 참고로 보여 드려요."));
            } else if (estimate.medianDepositWon() == null) {
                checks.add(new ConditionCheck("AREA_RENT_DATA", NEEDS_REVIEW, "시세 자료 부족: 최근 "
                        + RENT_EXTENDED_MONTHS + "개월 실거래가 " + estimate.transactionCount() + "건뿐이라 중앙값을 내지 않았어요."));
            } else {
                addMarketComparison(checks, "AREA_DEPOSIT", "보증금", estimate, estimate.medianDepositWon(),
                        housing.maxDepositWon());
                addMarketComparison(checks, "AREA_RENT", "월세", estimate, estimate.medianMonthlyRentWon(),
                        housing.maxMonthlyRentWon());
            }
            // This flow has district transaction medians but no verified listing facts.
            var housingEvaluation = NeighborhoodHousingEvaluator.evaluate(housing, null);
            checks.addAll(housingEvaluation.checks());
            checks.add(new ConditionCheck("MONTHLY_COST", NEEDS_REVIEW,
                    housing.maxMonthlyCostWon() == null
                            ? "월 지출 상한을 입력하고 개별 매물의 월세와 관리비를 확인해야 해요."
                            : "월 지출 상한 %,d원과 비교하려면 개별 매물의 월세와 관리비가 필요해요."
                                    .formatted(housing.maxMonthlyCostWon())));
        }

        MajorRoadProximity majorRoadProximity = null;
        if (request.stage() == Stage.FINAL && (orderedPreferences.contains(Preference.AWAY_FROM_MAJOR_ROADS)
                || orderedPreferences.contains(Preference.QUIET_AT_NIGHT))) {
            majorRoadProximity = majorRoadProximityByRegion.get(neighborhood.regionCode());
            if (majorRoadProximity == null) {
                checks.add(new ConditionCheck("MAJOR_ROAD_PROXIMITY", NEEDS_REVIEW,
                        "주요 도로 100m 이내 주거 건물 비율은 미확인이에요."));
            }
        }

        if (request.stage() == Stage.FINAL && orderedPreferences.contains(Preference.QUIET_AT_NIGHT)) {
            var comfort = comfortByRegion.get(neighborhood.regionCode());
            if (comfort != null && comfort.pubsPerResidentialPoint() != null) {
                checks.add(new ConditionCheck("NIGHTLIFE_DISTRIBUTION", NEEDS_REVIEW, String.format(Locale.ROOT,
                        "주거지 표본 10곳의 반경 300m 안 등록 주점이 건물 수를 반영해 평균 %.1f곳이에요.",
                        comfort.pubsPerResidentialPoint())));
            }
        }

        Map<Preference, FacilityAccess> facilities = request.stage() == Stage.FINAL && status != NOT_MATCHED
                ? findFacilityAccess(neighborhood, orderedPreferences, request.preferenceContexts(),
                        busRouteNumber, busRouteStopIds, request.commute().searchAreaCode() == null, onFacility) : Map.of();
        if (busRouteNumber != null && status != NOT_MATCHED && !facilities.containsKey(Preference.BUS_STOP)) {
            String explanation = busRouteStopIds.isEmpty()
                    ? busRouteNumber + "번의 경유 정류장 정보를 확인하지 못했어요."
                    : busRouteNumber + "번이 서는 정류장을 동네 기준점 3km 안의 좌표 자료에서 확인하지 못했어요.";
            checks.add(new ConditionCheck("BUS_ROUTE", NEEDS_REVIEW, explanation));
        }
        return new EvaluatedNeighborhood(neighborhood, status,
                new CommuteSummary(route.minutes(), commute.straightLineDistanceMeters(), route.transfers(),
                        routeSource, route.status()),
                estimate, List.copyOf(checks), facilities, majorRoadProximity);
    }

    private static void addMarketComparison(List<ConditionCheck> checks, String key, String label,
                                            HousingEstimate estimate, Long median, Long limit) {
        if (median == null || limit == null) {
            return;
        }
        String comparison = median > limit ? "예산 상한보다 높아요" : "예산 상한 이내예요";
        String basis = estimate.transactionMonth() == null
                ? "거래 " + estimate.transactionCount() + "건"
                : period(estimate) + " 거래 " + estimate.transactionCount() + "건";
        checks.add(new ConditionCheck(key, NEEDS_REVIEW,
                "시세 참고: 실거래 " + label + " 중앙값이 " + comparison + " (" + basis + ")."));
    }

    private Map<Preference, FacilityAccess> findFacilityAccess(Neighborhood neighborhood, Set<Preference> preferences,
                                                               Map<Preference, PreferenceContext> preferenceContexts,
                                                               String busRouteNumber, Set<String> busRouteStopIds,
                                                               boolean measureMapOrigins, Consumer<FacilityProgress> onFacility) {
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
                List<Facility> facilities = switch (preference) {
                    case BUS_STOP -> busRouteNumber == null || neighborhood.regionCode().startsWith("26")
                            ? busStops.findNearby(neighborhood.origin(), busRouteNumber, busRouteStopIds) : List.of();
                    case AWAY_FROM_MAJOR_ROADS, GREEN_SURROUNDINGS, QUIET_AT_NIGHT -> List.of();
                    default -> context == null ? facilityClient.findNearby(neighborhood.origin(), preference)
                            : facilityClient.findNearby(neighborhood.origin(), preference, context);
                };
                if (!facilities.isEmpty()) {
                    Facility facility = facilities.get(0);
                    WalkingRoute route = null;
                    if (measureMapOrigins) {
                        try {
                            route = walkingClient.findRoute(neighborhood.origin(), facility.position()).orElse(null);
                        } catch (QuotaExceededException limit) {
                            // Keep the marker even when the route quota is exhausted.
                        } catch (IOException exception) {
                            LOGGER.warn("Walking route lookup failed for {} in {}", preference, neighborhood.regionCode());
                        }
                    }
                    FacilityAccess access = new FacilityAccess(facility, route);
                    accessByPreference.put(preference, access);
                    onFacility.accept(new FacilityProgress(neighborhood.regionCode(), neighborhood.displayName(),
                            access.toEvidence(preference, false)));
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

    private RouteTiming findCommute(Neighborhood neighborhood, Point destination, TransportMode mode, UUID analysisId) {
        if (analysisId == null || Thread.currentThread().isInterrupted()) {
            return lookupCommute(neighborhood, destination, mode);
        }
        CommuteKey key = new CommuteKey(analysisId, neighborhood.regionCode(), neighborhood.origin(), destination, mode);
        if (reusableRoutes.size() >= MAX_REUSABLE_ROUTES && !reusableRoutes.containsKey(key)) {
            return lookupCommute(neighborhood, destination, mode);
        }
        CachedRoute cached = reusableRoutes.compute(key, (ignored, previous) -> {
            if (previous != null && previous.expiresAt().isAfter(Instant.now())) {
                return previous;
            }
            RouteTiming route = lookupCommute(neighborhood, destination, mode);
            Duration reuse = route.status() == CommuteLookupStatus.AVAILABLE || route.status() == CommuteLookupStatus.NO_ROUTE
                    ? ROUTE_REUSE_DURATION : ROUTE_FAILURE_REUSE_DURATION;
            return new CachedRoute(route, Instant.now().plus(reuse));
        });
        return cached.route();
    }

    private RouteTiming lookupCommute(Neighborhood neighborhood, Point destination, TransportMode mode) {
        if (Thread.currentThread().isInterrupted()) {
            return RouteTiming.missing(CommuteLookupStatus.UNAVAILABLE);
        }
        try {
            if (mode == TransportMode.CAR) {
                var minutes = drivingClient.findMinutes(neighborhood.origin(), destination);
                return minutes.isPresent() ? RouteTiming.available(minutes.getAsInt(), null)
                        : RouteTiming.missing(CommuteLookupStatus.NO_ROUTE);
            }
            return lookupTransit(neighborhood, destination, mode).orElseGet(() -> RouteTiming.missing(CommuteLookupStatus.NO_ROUTE));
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

    private Optional<RouteTiming> lookupTransit(Neighborhood neighborhood, Point destination, TransportMode mode)
            throws IOException, InterruptedException {
        try {
            Optional<RouteTiming> kakao = kakaoTransitClient.findRoute(
                            neighborhood.origin(), destination, mode)
                    .map(route -> RouteTiming.available(route.minutes(), route.transfers()));
            if (kakao.isPresent()) {
                return kakao;
            }
            // 카카오가 경로 없음으로 답해도 ODsay로 한 번 더 확인합니다. ODsay 장애는 카카오 판정을 유지합니다.
            try {
                return odsayTransitClient.findRoute(neighborhood.origin(), destination, mode)
                        .map(route -> RouteTiming.available(route.minutes(), route.transfers()));
            } catch (IOException odsayFailure) {
                return Optional.empty();
            }
        } catch (IOException kakaoFailure) {
            try {
                return odsayTransitClient.findRoute(neighborhood.origin(), destination, mode)
                        .map(route -> RouteTiming.available(route.minutes(), route.transfers()));
            } catch (IOException odsayFailure) {
                throw kakaoFailure instanceof QuotaExceededException ? kakaoFailure : odsayFailure;
            }
        }
    }

    private static Map<String, RankedCandidate> indexRanks(List<RankedCandidate> candidates) {
        return candidates.stream().collect(Collectors.toMap(RankedCandidate::regionCode, Function.identity()));
    }

    /** 동네 대표 지점 반경 500m 안의 공개 보안등과 생활방범·다목적 CCTV 위치 수입니다. */
    private NightWalkReference nightWalkReference(Neighborhood neighborhood) {
        double latitude = neighborhood.origin().latitude().doubleValue();
        double longitude = neighborhood.origin().longitude().doubleValue();
        return new NightWalkReference(NightWalkPoints.RADIUS_METERS,
                nightWalkPoints.countNear(NightWalkPoints.Kind.SECURITY_LIGHT, latitude, longitude),
                nightWalkPoints.countNear(NightWalkPoints.Kind.CRIME_PREVENTION_CCTV, latitude, longitude),
                nightWalkPoints.countNear(NightWalkPoints.Kind.MULTI_PURPOSE_CCTV, latitude, longitude),
                nightWalkPoints.source("L"), nightWalkPoints.source("C"),
                nightWalkPoints.countNearAny(latitude, longitude,
                        NightWalkPoints.Kind.CRIME_PREVENTION_CCTV, NightWalkPoints.Kind.MULTI_PURPOSE_CCTV));
    }

    /** 짧은 이름이 다른 후보와 겹치면(전국 검색에서 다른 시·도의 같은 구·동) 시·도까지 붙입니다. */
    private static String candidateName(Neighborhood neighborhood, List<EvaluatedNeighborhood> candidates) {
        String shortName = neighborhood.displayName();
        boolean shared = candidates.stream().map(EvaluatedNeighborhood::neighborhood)
                .anyMatch(other -> !other.regionCode().equals(neighborhood.regionCode())
                        && other.displayName().equals(shortName));
        return shared ? neighborhood.fullName() : shortName;
    }

    private static Candidate toCandidate(EvaluatedNeighborhood result, RankedCandidate confirmed, RankedCandidate reference,
                                         NightWalkReference nightWalk, String name) {
        Neighborhood neighborhood = result.neighborhood();
        RankedCandidate ranking = confirmed != null ? confirmed : reference;
        List<ScoreReason> reasons = ranking == null ? List.of() : ranking.reasons();
        List<FacilityEvidence> facilities = result.facilities().entrySet().stream()
                .sorted(Map.Entry.comparingByKey())
                .map(entry -> entry.getValue().toEvidence(entry.getKey(), false))
                .toList();

        return new Candidate(neighborhood.regionCode(), name,
                neighborhood.origin().latitude(), neighborhood.origin().longitude(), result.status(),
                confirmed == null ? null : confirmed.rank(), confirmed == null ? null : confirmed.totalScore(),
                reference == null ? null : reference.rank(), reference == null ? null : reference.totalScore(),
                result.commute(), result.housing(), result.checks(), reasons, facilities, result.majorRoadProximity(),
                nightWalk);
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

    private record CommuteKey(UUID analysisId, String regionCode, Point origin, Point destination, TransportMode mode) {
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
    }
}
