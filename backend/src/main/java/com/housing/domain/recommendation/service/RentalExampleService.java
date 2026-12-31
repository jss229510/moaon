package com.housing.domain.recommendation.service;

import com.housing.domain.recommendation.dto.NeighborhoodRecommendationRequest;
import com.housing.domain.recommendation.dto.NeighborhoodRecommendationRequest.BuildingType;
import com.housing.domain.recommendation.dto.NeighborhoodRecommendationRequest.HousingConditions;
import com.housing.domain.recommendation.dto.NeighborhoodRecommendationRequest.LeaseType;
import com.housing.domain.recommendation.dto.NeighborhoodRecommendationRequest.Preference;
import com.housing.domain.recommendation.dto.NeighborhoodRecommendationRequest.PreferenceContext;
import com.housing.domain.recommendation.dto.NeighborhoodRecommendationRequest.RoomType;
import com.housing.domain.recommendation.dto.NeighborhoodRecommendationResponse.CandidateStatus;
import com.housing.domain.recommendation.dto.NeighborhoodRecommendationResponse.ConditionCheck;
import com.housing.domain.recommendation.service.CentumCandidateCatalog.Neighborhood;
import com.housing.domain.recommendation.service.CentumCandidateCatalog.Point;
import com.housing.domain.recommendation.service.KakaoAddressClient.ResolvedAddress;
import com.housing.domain.recommendation.service.KakaoFacilityClient.Facility;
import com.housing.domain.recommendation.service.MolitRentClient.RentTransaction;
import jakarta.validation.Valid;
import jakarta.validation.constraints.AssertTrue;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Positive;
import jakarta.validation.constraints.Size;
import org.springframework.stereotype.Service;
import tools.jackson.databind.ObjectMapper;

import java.io.IOException;
import java.io.InputStream;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.YearMonth;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.EnumMap;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

/** Searches historical rental examples and scores access from their verified parcel locations. */
@Service
public final class RentalExampleService {
    private static final int DEFAULT_LIMIT = 6;
    private static final int DEFAULT_MONTHS = 3;
    private static final int EXTENDED_MONTHS = 6;
    private static final int MAX_ROUTE_CALLS = 60;
    private static final Duration RENT_BUDGET = Duration.ofSeconds(25);
    private static final Duration WALK_BUDGET = Duration.ofSeconds(35);
    private static final Duration WALK_TTL = Duration.ofMinutes(15);
    private static final int MAX_CACHED_WALKS = 1024;

    private final MolitRentClient rents;
    private final KakaoAddressClient addresses;
    private final KakaoFacilityClient facilities;
    private final KakaoWalkingClient walking;
    private final BusanBusStopClient busStops;
    private final ResidentialWalkingSampler sampler;
    private final RegionalCandidateCatalog catalog;
    private final Map<WalkKey, CachedWalk> walkCache = new LinkedHashMap<>(16, 0.75f, true);

    RentalExampleService(MolitRentClient rents, KakaoAddressClient addresses, KakaoFacilityClient facilities,
                         KakaoWalkingClient walking, BusanBusStopClient busStops, ResidentialWalkingSampler sampler,
                         ObjectMapper mapper) throws IOException {
        this.rents = rents;
        this.addresses = addresses;
        this.facilities = facilities;
        this.walking = walking;
        this.busStops = busStops;
        this.sampler = sampler;
        try (InputStream source = RentalExampleService.class.getResourceAsStream("/regional-candidates.json")) {
            this.catalog = RegionalCandidateCatalog.load(mapper, source);
        }
    }

    public Response search(Request request) throws IOException, InterruptedException {
        return search(request, null);
    }

    public Response search(Request request, String area) throws IOException, InterruptedException {
        List<Neighborhood> scope;
        if (area == null) {
            if (request.regionCode() == null) throw new IllegalArgumentException("법정동 코드를 입력해 주세요.");
            scope = catalog.candidatesFor(request.regionCode()).stream()
                    .filter(n -> n.regionCode().equals(request.regionCode())).toList();
        } else {
            // 같은 이름의 구가 여러 시도에 있으면 임의의 지역을 선택하지 않는다.
            String label = area.strip().replaceAll("\\s+", " ");
            scope = catalog.candidatesFor("ALL").stream().filter(n ->
                    List.of(n.district(), n.name(), n.fullName(), n.displayName(), n.province() + " " + n.district()).contains(label)).toList();
        }
        if (scope.isEmpty() || scope.stream().map(n -> n.regionCode().substring(0, 5)).distinct().count() != 1)
            throw new IllegalArgumentException("시도와 시군구를 함께 입력해 주세요.");
        Neighborhood first = scope.get(0);
        String district = first.regionCode().substring(0, 5);
        Map<String, Neighborhood> byName = new HashMap<>();
        scope.forEach(n -> byName.put(n.name(), n));
        int limit = request.limit() == null ? DEFAULT_LIMIT : request.limit();
        YearMonth latest = YearMonth.now(ZoneId.of("Asia/Seoul")).minusMonths(1);
        Market market = loadMarket(district, byName, request.housing(), latest, limit);
        List<Example> examples = new ArrayList<>();
        for (TradeGroup group : market.groups().stream()
                .sorted(candidateOrder(request.housing())).limit(limit).toList()) {
            ResolvedAddress address = null;
            try {
                address = addresses.resolve(group.neighborhood(), group.first().type(), group.first().transaction()).orElse(null);
            } catch (IOException ignored) {
                // Retain the historical transaction without inventing an address or coordinates.
            }
            examples.add(new Example(group, address));
        }

        List<Preference> order = request.preferenceOrder();
        List<Preference> selected = new ArrayList<>(order);
        request.preferences().stream().sorted().filter(preference -> !selected.contains(preference)).forEach(selected::add);
        List<Example> located = examples.stream().filter(example -> example.address != null).toList();
        int walkCalls = measure(located, selected, request);

        Set<Preference> comparable = selected.stream().filter(preference -> !located.isEmpty()
                && located.stream().allMatch(example -> example.access.containsKey(preference)))
                .collect(java.util.stream.Collectors.toUnmodifiableSet());
        List<NeighborhoodRanker.RankingCandidate> candidates = located.stream().map(example ->
                new NeighborhoodRanker.RankingCandidate(example.group.first().id(), CandidateStatus.MATCHED, null,
                        coverage(example, comparable, request.maxWalkMinutes()))).toList();
        var rank = NeighborhoodRanker.rank(candidates, comparable, order).confirmed();
        Map<String, NeighborhoodRanker.RankedCandidate> ranks = new HashMap<>();
        rank.candidates().forEach(candidate -> ranks.put(candidate.regionCode(), candidate));
        List<Listing> results = examples.stream().map(example -> toListing(example, example.group.neighborhood(), request, ranks, comparable))
                .sorted(Comparator.comparing(Listing::lifestyleRank, Comparator.nullsLast(Comparator.naturalOrder()))
                        .thenComparing(Listing::contractDate, Comparator.nullsLast(Comparator.reverseOrder()))
                        .thenComparing(Listing::id)).toList();
        return new Response(scope.size() == 1 ? first.regionCode() : district, area == null ? first.fullName() : area, market.firstMonth(), latest,
                market.partial(), results, selected.stream().filter(preference -> !comparable.contains(preference)).toList(), walkCalls);
    }

    private Market loadMarket(String district, Map<String, Neighborhood> byName, HousingConditions housing, YearMonth latest, int limit)
            throws IOException, InterruptedException {
        List<BuildingType> types = housing.buildingType() == null ? List.of(BuildingType.values()) : List.of(housing.buildingType());
        Map<String, TradeGroup> groups = new LinkedHashMap<>();
        long deadline = System.nanoTime() + RENT_BUDGET.toNanos();
        boolean partial = false;
        int successes = 0;
        int queriedMonths = 0;
        for (int offset = 0; offset < EXTENDED_MONTHS; offset++) {
            if (offset >= DEFAULT_MONTHS && groups.size() >= limit) break;
            YearMonth month = latest.minusMonths(offset);
            for (BuildingType type : types) {
                if (System.nanoTime() >= deadline) {
                    partial = true;
                    break;
                }
                List<RentTransaction> transactions;
                try {
                    transactions = rents.fetchWithinDeadline(type, district, month, deadline);
                    successes++;
                } catch (IOException unavailable) {
                    partial = true;
                    continue;
                }
                for (RentTransaction transaction : transactions) {
                    Neighborhood neighborhood = byName.get(NeighborhoodRentAggregator.neighborhoodKey(transaction.neighborhood()));
                    if (neighborhood == null) continue;
                    Trade trade = filter(type, transaction, housing, neighborhood.regionCode());
                    if (trade == null) continue;
                    String groupKey = groupKey(neighborhood, trade);
                    groups.compute(groupKey, (key, previous) -> previous == null ? new TradeGroup(neighborhood, trade, 1)
                            : new TradeGroup(neighborhood, newer(previous.first(), trade), previous.count() + 1));
                }
            }
            queriedMonths = offset + 1;
            if (System.nanoTime() >= deadline) {
                partial |= offset + 1 < DEFAULT_MONTHS || (offset + 1 < EXTENDED_MONTHS && groups.size() < limit);
                break;
            }
        }
        if (successes == 0) throw new IOException("MOLIT rental examples unavailable");
        return new Market(List.copyOf(groups.values()), latest.minusMonths(Math.max(0, queriedMonths - 1)), partial);
    }

    static Trade filter(BuildingType type, RentTransaction transaction, HousingConditions housing, String regionCode) {
        // An actual contract supplies rent, deposit and area, but no verified room layout or management fee.
        LeaseType lease = transaction.monthlyRentWon() > 0 ? LeaseType.MONTHLY : LeaseType.JEONSE;
        if (lease == LeaseType.JEONSE && transaction.depositWon() == 0) return null;
        var evaluation = NeighborhoodHousingEvaluator.evaluate(housing, new NeighborhoodHousingEvaluator.ListingFacts(
                lease, type, null, transaction.exclusiveAreaSquareMeters(), transaction.depositWon(), transaction.monthlyRentWon(), null));
        if (evaluation.status() == CandidateStatus.NOT_MATCHED) return null;
        String fingerprint = regionCode + "|" + type + "|" + transaction;
        String id = "rent-" + UUID.nameUUIDFromBytes(fingerprint.getBytes(StandardCharsets.UTF_8));
        return new Trade(id, type, lease, transaction, evaluation, estimateRoom(transaction.exclusiveAreaSquareMeters()));
    }

    private static RoomType estimateRoom(BigDecimal area) {
        if (area == null) return null;
        if (area.compareTo(BigDecimal.valueOf(25)) < 0) return RoomType.ONE_ROOM;
        if (area.compareTo(BigDecimal.valueOf(35)) < 0) return RoomType.ONE_AND_HALF_ROOM;
        return RoomType.TWO_ROOM;
    }

    private static String groupKey(Neighborhood neighborhood, Trade trade) {
        var query = KakaoAddressClient.addressQuery(neighborhood, trade.type(), trade.transaction());
        if (query == null) return trade.id();
        return trade.type() + "|" + query.address() + "|" + trade.transaction().buildingName();
    }

    private static Trade newer(Trade first, Trade second) {
        Comparator<Trade> recent = Comparator.comparing((Trade trade) -> trade.transaction().contractDate(),
                Comparator.nullsFirst(Comparator.naturalOrder())).thenComparing(Trade::id);
        return recent.compare(first, second) >= 0 ? first : second;
    }

    private static Comparator<TradeGroup> candidateOrder(HousingConditions housing) {
        return Comparator.comparing((TradeGroup group) -> KakaoAddressClient.addressQuery(group.neighborhood(),
                        group.first().type(), group.first().transaction()) == null)
                .thenComparing(group -> group.first().evaluation().status() != CandidateStatus.MATCHED)
                .thenComparing(group -> housing.roomType() != null && housing.roomType() != group.first().estimatedRoom())
                .thenComparing(group -> group.first().transaction().contractDate(), Comparator.nullsLast(Comparator.reverseOrder()))
                .thenComparing(group -> group.first().id());
    }

    private int measure(List<Example> examples, List<Preference> preferences, Request request) throws InterruptedException {
        long deadline = System.nanoTime() + WALK_BUDGET.toNanos();
        int calls = 0;
        boolean quotaReached = false;
        String routeNumber = request.busRouteNumber();
        Set<String> routeStops = routeNumber == null ? Set.of() : busStops.findRouteStopIds(routeNumber);
        for (Preference preference : preferences) {
            PreferenceContext context = request.preferenceContexts().get(preference);
            if (!sampler.supports(preference, context)) continue;
            if (preference == Preference.BUS_STOP && routeNumber != null
                    && (!request.regionCode().startsWith("26") || routeStops.isEmpty())) continue;
            for (Example example : examples) {
                if (Thread.currentThread().isInterrupted()) throw new InterruptedException();
                Point origin = example.address.position();
                WalkKey key = new WalkKey(origin, preference, context, preference == Preference.BUS_STOP ? routeNumber : null);
                Access cached = cachedWalk(key);
                if (cached != null) {
                    example.access.put(preference, cached);
                    continue;
                }
                if (quotaReached || calls >= MAX_ROUTE_CALLS || System.nanoTime() >= deadline) continue;
                try {
                    List<Facility> nearby = preference == Preference.BUS_STOP ? busStops.findNearby(origin, routeNumber, routeStops)
                            : facilities.findNearby(origin, preference, context);
                    if (nearby.isEmpty() || System.nanoTime() >= deadline) continue;
                    Facility facility = nearby.get(0);
                    calls++;
                    var route = walking.findRoute(origin, facility.position()).orElse(null);
                    if (route == null) continue;
                    Access access = new Access(facility.name(), route.seconds());
                    example.access.put(preference, access);
                    rememberWalk(key, access);
                } catch (RouteQuotaCooldown.QuotaExceededException limit) {
                    quotaReached = true;
                } catch (IOException unavailable) {
                    // A missing route is excluded from comparable scoring rather than treated as zero.
                }
            }
        }
        return calls;
    }

    private synchronized Access cachedWalk(WalkKey key) {
        CachedWalk cached = walkCache.get(key);
        if (cached != null && Instant.now().isBefore(cached.expiresAt())) return cached.access();
        walkCache.remove(key);
        return null;
    }

    private synchronized void rememberWalk(WalkKey key, Access access) {
        walkCache.put(key, new CachedWalk(access, Instant.now().plus(WALK_TTL)));
        if (walkCache.size() > MAX_CACHED_WALKS) walkCache.remove(walkCache.keySet().iterator().next());
    }

    private static Map<Preference, NeighborhoodRanker.Coverage> coverage(Example example, Set<Preference> comparable,
                                                                       Map<Preference, Integer> targets) {
        Map<Preference, NeighborhoodRanker.Coverage> coverage = new EnumMap<>(Preference.class);
        for (Preference preference : comparable) {
            Access access = example.access.get(preference);
            int target = NeighborhoodRanker.targetMinutes(preference, targets);
            int fulfilled = access.seconds() <= target * 60L ? 1 : 0;
            coverage.put(preference, new NeighborhoodRanker.Coverage(1, 1, fulfilled, 1, fulfilled,
                    fulfilled == 1 ? access.seconds() : 0, target));
        }
        return coverage;
    }

    private static Listing toListing(Example example, Neighborhood neighborhood, Request request,
                                     Map<String, NeighborhoodRanker.RankedCandidate> ranks, Set<Preference> comparable) {
        Trade trade = example.group.first();
        RentTransaction transaction = trade.transaction();
        var ranked = ranks.get(trade.id());
        ResolvedAddress address = example.address;
        List<LifestyleEvidence> evidence = request.preferences().stream().sorted().map(preference -> {
            Access access = example.access.get(preference);
            boolean included = access != null && comparable.contains(preference) && ranked != null;
            Integer target = NeighborhoodRanker.DEFAULT_TARGET_MINUTES.containsKey(preference)
                    ? NeighborhoodRanker.targetMinutes(preference, request.maxWalkMinutes()) : null;
            return new LifestyleEvidence(preference, access == null ? null : access.name(),
                    access == null ? null : (int) ((access.seconds() + 59L) / 60), target,
                    access == null ? null : access.seconds() <= target * 60L ? 100 : 0, included);
        }).toList();
        return new Listing(trade.id(), transaction.buildingName() == null ? neighborhood.name() + " 실거래 사례" : transaction.buildingName(),
                neighborhood.fullName(), trade.type(), trade.lease(), transaction.depositWon(), transaction.monthlyRentWon(),
                null, transaction.exclusiveAreaSquareMeters(), null, trade.estimatedRoom(), transaction.floor(),
                transaction.buildYear(), transaction.contractDate(), transaction.contractType(), example.group.count(),
                address == null ? null : address.lotAddress(), address == null ? null : address.roadAddress(),
                address == null ? null : address.position().latitude(), address == null ? null : address.position().longitude(),
                trade.evaluation().status(), trade.evaluation().checks(), ranked == null ? null : ranked.totalScore(),
                ranked == null ? null : ranked.rank(), evidence, "RENTAL_TRANSACTION");
    }

    public record Request(@Pattern(regexp = "[0-9]{10}") String regionCode,
                          @NotNull @Valid HousingConditions housing,
                          @Size(max = 10) Set<@NotNull Preference> preferences,
                          @Size(max = 10) List<@NotNull Preference> preferenceOrder,
                          Map<Preference, @NotNull @Positive @Max(999) Integer> maxWalkMinutes,
                          Map<@NotNull Preference, @NotNull PreferenceContext> preferenceContexts,
                          @Pattern(regexp = "[0-9]{1,4}(?:-[0-9]{1,2})?(?:\\(심야\\))?") String busRouteNumber,
                          @Positive @Max(6) Integer limit) {
        public Request {
            if (preferences == null) preferences = Set.of();
            if (preferenceOrder == null) preferenceOrder = List.of();
            if (maxWalkMinutes == null) maxWalkMinutes = Map.of();
            if (preferenceContexts == null) preferenceContexts = Map.of();
        }

        @AssertTrue(message = "선택한 생활환경 항목에 맞게 후속 조건을 지정해 주세요.")
        public boolean isPreferenceSelectionValid() {
            var request = new NeighborhoodRecommendationRequest(NeighborhoodRecommendationRequest.Stage.FINAL,
                    null, housing, preferences, preferenceOrder, maxWalkMinutes, null, preferenceContexts, busRouteNumber);
            return request.isPreferenceOrderValid() && request.isMaxWalkMinutesValid()
                    && request.isPreferenceContextsValid() && request.isBusRouteNumberValid();
        }
    }

    public record Response(String regionCode, String regionName, YearMonth firstMonth, YearMonth latestMonth,
                           boolean partial, List<Listing> listings, List<Preference> excludedCriteria, int walkingRouteCalls) {}

    public record Listing(String id, String title, String region, BuildingType buildingType, LeaseType leaseType,
                          long depositWon, long monthlyRentWon, Long maintenanceWon, BigDecimal areaSquareMeters,
                          RoomType roomType, RoomType estimatedRoomType, Integer floor, Integer buildYear,
                          LocalDate contractDate, String contractType, int matchingTransactionCount,
                          String lotAddress, String roadAddress, BigDecimal latitude, BigDecimal longitude,
                          CandidateStatus housingStatus, List<ConditionCheck> conditionChecks,
                          Integer lifestyleScore, Integer lifestyleRank, List<LifestyleEvidence> lifestyleEvidence,
                          String sourceKind) {}

    public record LifestyleEvidence(Preference preference, String name, Integer walkingMinutes, Integer targetMinutes,
                                    Integer score, boolean includedInScore) {}

    record Trade(String id, BuildingType type, LeaseType lease, RentTransaction transaction,
                 NeighborhoodHousingEvaluator.Evaluation evaluation, RoomType estimatedRoom) {}
    private record TradeGroup(Neighborhood neighborhood, Trade first, int count) {}
    private record Market(List<TradeGroup> groups, YearMonth firstMonth, boolean partial) {}
    private record Access(String name, int seconds) {}
    private record WalkKey(Point point, Preference preference, PreferenceContext context, String busRouteNumber) {}
    private record CachedWalk(Access access, Instant expiresAt) {}

    private static final class Example {
        private final TradeGroup group;
        private final ResolvedAddress address;
        private final Map<Preference, Access> access = new EnumMap<>(Preference.class);

        private Example(TradeGroup group, ResolvedAddress address) {
            this.group = group;
            this.address = address;
        }
    }
}
