/** 주거 도보 표본 추출 기능을 제공합니다. */
package com.housing.domain.recommendation.service;

import com.housing.domain.recommendation.dto.NeighborhoodRecommendationRequest.Preference;
import com.housing.domain.recommendation.dto.NeighborhoodRecommendationRequest.PreferenceContext;
import com.housing.domain.recommendation.service.CentumCandidateCatalog.Point;
import com.housing.domain.recommendation.service.KakaoFacilityClient.Facility;
import com.housing.domain.recommendation.service.KakaoWalkingClient.WalkingRoute;
import com.housing.domain.recommendation.service.RouteQuotaCooldown.QuotaExceededException;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

import java.io.IOException;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.time.Duration;
import java.time.Instant;

/** Measures residential access for one preference within a single analysis. */
@Component
final class ResidentialWalkingSampler {
    static final int MAX_ROUTE_CALLS = 150;
    private static final Duration WALK_REUSE_DURATION = Duration.ofMinutes(15);
    private static final int MAX_CACHED_WALKS = 1024;
    private static final Set<Preference> WALKABLE = Set.of(
            Preference.STATION_ACCESS, Preference.BUS_STOP, Preference.CONVENIENCE_STORE,
            Preference.HOUSEHOLD_GOODS_STORE, Preference.GROCERY_STORE, Preference.LAUNDROMAT,
            Preference.CLINIC, Preference.PHARMACY, Preference.PARK, Preference.GYM,
            Preference.LIBRARY, Preference.CULTURAL_FACILITY, Preference.CAFE, Preference.RESTAURANT, Preference.PC_BANG);

    private final KakaoFacilityClient facilities;
    private final KakaoWalkingClient walking;
    private final BusanBusStopClient busStops;
    private final Map<String, Samples> catalog;
    private final RegionalResidentialSamples regionalSamples;
    private final Map<WalkKey, CachedWalk> recentWalks = new LinkedHashMap<>(16, 0.75f, true);

    ResidentialWalkingSampler(KakaoFacilityClient facilities, KakaoWalkingClient walking, BusanBusStopClient busStops,
                              ObjectMapper mapper) throws IOException {
        this(facilities, walking, busStops, mapper, null);
    }

    @Autowired
    ResidentialWalkingSampler(KakaoFacilityClient facilities, KakaoWalkingClient walking, BusanBusStopClient busStops,
                              ObjectMapper mapper, RegionalResidentialSamples regionalSamples) throws IOException {
        this.regionalSamples = regionalSamples;
        this.facilities = facilities;
        this.walking = walking;
        this.busStops = busStops;
        try (InputStream source = ResidentialWalkingSampler.class.getResourceAsStream("/residential-sampling-points.json")) {
            if (source == null) throw new IOException("Residential sampling catalog is missing");
            JsonNode root = mapper.readTree(source);
            if (root.required("schemaVersion").asInt() != 1 || !root.required("candidates").isObject()) {
                throw new IOException("Invalid residential sampling catalog");
            }
            Map<String, Samples> regions = new HashMap<>();
            for (var region : root.required("candidates").properties()) {
                regions.put(region.getKey(), new Samples(
                        readPoints(region.getValue().required("baselinePoints"), 10),
                        readPoints(region.getValue().required("points"), 20)));
            }
            catalog = Map.copyOf(regions);
        }
    }

    boolean hasSamples(String regionCode) {
        return catalog.containsKey(regionCode);
    }

    Map<String, List<Sample>> prepareRegionalSamples(List<String> regionCodes) throws InterruptedException {
        if (regionalSamples == null) return Map.of();
        return regionalSamples.loadAvailable(regionCodes.stream().filter(code -> !catalog.containsKey(code)).toList());
    }

    boolean supports(Preference preference, PreferenceContext context) {
        return WALKABLE.contains(preference) && (context == null || switch (context) {
            case CONVENIENCE_STORE_ON_COMMUTE, PHARMACY_ON_COMMUTE, PHARMACY_OPEN_WEEKENDS,
                    LONG_WEEKEND_WALK, DOG_WALK -> false;
            default -> true;
        });
    }

    List<Observation> measure(List<String> regionCodes, int sampleSize, Preference preference,
                              PreferenceContext context, String busRouteNumber, Set<String> routeStopIds,
                              QueryBudget budget) throws InterruptedException {
        return measure(regionCodes, sampleSize, preference, context, busRouteNumber, routeStopIds, budget, Map.of());
    }

    List<Observation> measure(List<String> regionCodes, int sampleSize, Preference preference,
                              PreferenceContext context, String busRouteNumber, Set<String> routeStopIds,
                              QueryBudget budget, Map<String, List<Sample>> regional) throws InterruptedException {
        if ((sampleSize != 10 && sampleSize != 20) || !supports(preference, context)
                || Set.copyOf(regionCodes).size() != regionCodes.size()
                || regionCodes.stream().anyMatch(code -> !catalog.containsKey(code)
                        && (!regional.containsKey(code) || regional.get(code).size() != sampleSize))) {
            throw new IllegalArgumentException("Unsupported residential walking sample");
        }

        List<Observation> results = new ArrayList<>();
        for (int index = 0; index < sampleSize; index++) {
            for (String regionCode : regionCodes) {
                if (Thread.currentThread().isInterrupted()) throw new InterruptedException();
                Samples samples = catalog.get(regionCode);
                Sample sample = (samples == null ? regional.get(regionCode)
                        : sampleSize == 10 ? samples.baseline() : samples.expanded()).get(index);
                WalkKey key = new WalkKey(regionCode, sample, preference, context, busRouteNumber);
                Observation result = busRouteNumber != null && routeStopIds.isEmpty() ? null : reusableWalk(key);
                if (result != null) {
                    results.add(result);
                    continue;
                }
                if (budget.quotaReached) {
                    result = missing(regionCode, sample, Status.QUOTA_EXCEEDED);
                } else if (!budget.canQuery()) {
                    result = missing(regionCode, sample, Status.BUDGET_EXHAUSTED);
                } else if (busRouteNumber != null && (routeStopIds.isEmpty() || !regionCode.startsWith("26"))) {
                    result = missing(regionCode, sample, Status.UNAVAILABLE);
                } else {
                    try {
                        result = measurePoint(regionCode, sample, preference, context, busRouteNumber,
                                routeStopIds, budget);
                        if (result.status() == Status.AVAILABLE) rememberWalk(key, result);
                    } catch (QuotaExceededException limit) {
                        budget.quotaReached = true;
                        result = missing(regionCode, sample, Status.QUOTA_EXCEEDED);
                    } catch (IOException lookupFailure) {
                        result = missing(regionCode, sample, Status.UNAVAILABLE);
                    }
                }
                results.add(result);
            }
        }
        return List.copyOf(results);
    }

    private Observation measurePoint(String region, Sample sample, Preference preference, PreferenceContext context,
                                     String busRouteNumber, Set<String> routeStopIds, QueryBudget budget)
            throws IOException, InterruptedException {
        List<Facility> nearby = preference == Preference.BUS_STOP
                ? busStops.findNearby(sample.position(), busRouteNumber, routeStopIds)
                : context == null ? facilities.findNearby(sample.position(), preference)
                        : facilities.findNearby(sample.position(), preference, context);
        if (nearby.isEmpty()) return missing(region, sample, Status.NO_CANDIDATE);
        if (!budget.canQuery()) return missing(region, sample, Status.BUDGET_EXHAUSTED);
        // The nearest searched facility gets one route lookup per point.
        Facility facility = nearby.get(0);
        budget.routeCalls++;
        WalkingRoute route = walking.findRoute(sample.position(), facility.position()).orElse(null);
        return route == null ? missing(region, sample, Status.NO_ROUTE)
                : new Observation(region, sample, Status.AVAILABLE, facility, route);
    }

    private synchronized Observation reusableWalk(WalkKey key) {
        CachedWalk cached = recentWalks.get(key);
        if (cached == null) return null;
        if (cached.expiresAt().isAfter(Instant.now())) return cached.observation();
        recentWalks.remove(key);
        return null;
    }

    private synchronized void rememberWalk(WalkKey key, Observation observation) {
        recentWalks.put(key, new CachedWalk(observation, Instant.now().plus(WALK_REUSE_DURATION)));
        if (recentWalks.size() > MAX_CACHED_WALKS) recentWalks.remove(recentWalks.keySet().iterator().next());
    }

    static final class QueryBudget {
        private final long deadline = System.nanoTime() + Duration.ofSeconds(35).toNanos();
        private boolean quotaReached;
        private int routeCalls;

        boolean canQuery() {
            return routeCalls < MAX_ROUTE_CALLS && System.nanoTime() - deadline < 0;
        }
    }

    private static Observation missing(String region, Sample sample, Status status) {
        return new Observation(region, sample, status, null, null);
    }

    private static List<Sample> readPoints(JsonNode values, int expected) throws IOException {
        if (!values.isArray() || values.size() != expected) throw new IOException("Invalid residential sample size");
        List<Sample> points = new ArrayList<>(expected);
        for (JsonNode point : values) {
            String id = point.required("id").asString();
            var latitude = point.required("latitude").decimalValue();
            var longitude = point.required("longitude").decimalValue();
            int weight = point.required("representedBuildings").asInt();
            if (id.isBlank() || weight <= 0) throw new IOException("Invalid residential sample point");
            points.add(new Sample(id, new Point(latitude, longitude), weight));
        }
        return List.copyOf(points);
    }

    enum Status { AVAILABLE, NO_CANDIDATE, NO_ROUTE, UNAVAILABLE, QUOTA_EXCEEDED, BUDGET_EXHAUSTED }

    record Observation(String regionCode, Sample sample, Status status, Facility facility, WalkingRoute route) {}
    record Sample(String id, Point position, int representedBuildings) {}
    private record Samples(List<Sample> baseline, List<Sample> expanded) {}
    private record WalkKey(String regionCode, Sample sample, Preference preference,
                           PreferenceContext context, String busRouteNumber) {}
    private record CachedWalk(Observation observation, Instant expiresAt) {}
}

