package com.housing.domain.recommendation.service;

import com.housing.domain.recommendation.service.CentumCandidateCatalog.Point;
import com.housing.domain.recommendation.service.ResidentialWalkingSampler.Sample;
import jakarta.annotation.PreDestroy;
import java.io.IOException;
import java.security.GeneralSecurityException;
import java.security.KeyStore;
import javax.net.ssl.SSLContext;
import javax.net.ssl.TrustManagerFactory;
import java.math.BigDecimal;
import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.Callable;
import java.util.concurrent.CancellationException;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

/** Builds weighted residential samples from the public MOIS building-footprint layer. */
@Component
final class RegionalResidentialSamples {
    private static final Logger LOGGER = LoggerFactory.getLogger(RegionalResidentialSamples.class);
    private static final String QUERY_URL =
            "https://portal.esrikr.com/arcgis/rest/services/MOIS_KR_Buildings_v2/FeatureServer/0/query";
    private static final String RESIDENTIAL_USES = "('01000','01001','01002','01003','02000','02001','02002','02003')";
    private static final int PAGE_SIZE = 1000;
    private static final int MAX_PAGES = 20;
    private static final int SAMPLE_SIZE = 10;
    private static final Duration CACHE_TTL = Duration.ofHours(24);
    private static final int MAX_CACHED_REGIONS = 512;

    private final HttpClient http = createHttpClient();
    private final ExecutorService workers = Executors.newFixedThreadPool(4);
    private final Map<String, CachedSamples> cache = new LinkedHashMap<>(16, 0.75f, true);
    private final ObjectMapper mapper;

    RegionalResidentialSamples(ObjectMapper mapper) {
        this.mapper = mapper;
    }

    private static HttpClient createHttpClient() {
        var builder = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(3));
        if (!System.getProperty("os.name", "").startsWith("Windows")
                || System.getProperty("javax.net.ssl.trustStore") != null) {
            return builder.build();
        }

        // Use Windows trust for this public data source while retaining TLS verification.
        try {
            KeyStore trustStore = KeyStore.getInstance("Windows-ROOT");
            trustStore.load(null, null);
            var managers = TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm());
            managers.init(trustStore);
            var ssl = SSLContext.getInstance("TLS");
            ssl.init(null, managers.getTrustManagers(), null);
            return builder.sslContext(ssl).build();
        } catch (GeneralSecurityException | IOException failure) {
            LOGGER.warn("Windows trust store could not be loaded for the residential data source");
            return builder.build();
        }
    }

    Map<String, List<Sample>> loadAvailable(List<String> regionCodes) throws InterruptedException {
        List<Callable<List<Sample>>> tasks = regionCodes.stream()
                .<Callable<List<Sample>>>map(code -> () -> getSamples(code)).toList();
        var results = workers.invokeAll(tasks, 24, TimeUnit.SECONDS);
        Map<String, List<Sample>> available = new HashMap<>();
        for (int i = 0; i < results.size(); i++) {
            try {
                var samples = results.get(i).get();
                if (!samples.isEmpty()) available.put(regionCodes.get(i), samples);
            } catch (CancellationException failure) {
                LOGGER.debug("Residential sample timed out for area {}", regionCodes.get(i));
            } catch (ExecutionException failure) {
                LOGGER.debug("Residential sample unavailable for area {}: {}",
                        regionCodes.get(i), failure.getCause().getClass().getSimpleName());
            }
        }
        return Map.copyOf(available);
    }

    private List<Sample> getSamples(String code) throws IOException, InterruptedException {
        synchronized (cache) {
            CachedSamples existing = cache.get(code);
            if (existing != null && existing.expiresAt().isAfter(Instant.now())) return existing.points();
        }

        List<Sample> samples = buildSamples(code, fetchBuildings(code));
        synchronized (cache) {
            cache.put(code, new CachedSamples(samples, Instant.now().plus(CACHE_TTL)));
            if (cache.size() > MAX_CACHED_REGIONS) cache.remove(cache.keySet().iterator().next());
        }
        return samples;
    }

    private List<Building> fetchBuildings(String code) throws IOException, InterruptedException {
        if (!code.matches("[0-9]{8}00")) throw new IOException("Invalid residential sampling area");
        // Town-level candidates include every legal village in their parent eup or myeon.
        String where = "sig_cd='" + code.substring(0, 5) + "' AND emd_cd='" + code.substring(5, 8)
                + "' AND buld_se_cd='0' AND bdtyp_cd IN " + RESIDENTIAL_USES;
        String query = QUERY_URL + "?f=json&returnGeometry=false&returnCentroid=true&outSR=4326"
                + "&outFields=objectid,li_cd,bul_man_no&orderByFields=objectid%20ASC&resultRecordCount=" + PAGE_SIZE
                + "&where=" + URLEncoder.encode(where, StandardCharsets.UTF_8);
        Map<String, Building> buildings = new LinkedHashMap<>();
        int offset = 0;
        long lastId = -1;
        for (int page = 0; page < MAX_PAGES; page++) {
            var request = HttpRequest.newBuilder(URI.create(query + "&resultOffset=" + offset))
                    .timeout(Duration.ofSeconds(8)).GET().build();
            var response = http.send(request, HttpResponse.BodyHandlers.ofByteArray());
            if (response.statusCode() != 200) throw new IOException("Residential building query failed");
            JsonNode body = mapper.readTree(response.body());
            JsonNode rows = body.path("features");
            int crs = body.path("spatialReference").path("latestWkid")
                    .asInt(body.path("spatialReference").path("wkid").asInt());
            if (!rows.isArray() || (!rows.isEmpty() && crs != 4326)) {
                throw new IOException("Invalid residential building response");
            }

            for (JsonNode row : rows) {
                JsonNode attributes = row.path("attributes");
                long id = attributes.path("objectid").asLong(-1);
                JsonNode centroid = row.path("centroid");
                double x = centroid.path("x").asDouble(Double.NaN);
                double y = centroid.path("y").asDouble(Double.NaN);
                if (id <= lastId || !(x > 124 && x < 133 && y > 32 && y < 40)) {
                    throw new IOException("Invalid residential building centroid or pagination");
                }
                lastId = id;
                String serial = attributes.path("bul_man_no").stringValue("");
                String key = serial.isBlank() ? "id:" + id : attributes.path("li_cd").asString() + ":" + serial;
                buildings.putIfAbsent(key, new Building(id, x, y));
            }

            if (!body.path("exceededTransferLimit").asBoolean(false)) return List.copyOf(buildings.values());
            if (rows.isEmpty()) throw new IOException("Residential building page did not advance");
            offset += rows.size();
        }
        throw new IOException("Residential building query reached its page limit");
    }

    static List<Sample> buildSamples(String code, List<Building> buildings) {
        if (buildings.size() < SAMPLE_SIZE) return List.of();
        double averageLatitude = buildings.stream().mapToDouble(Building::latitude).average().orElseThrow();
        // Scale the longitude axis into comparable local distance units.
        double longitudeScale = Math.cos(Math.toRadians(averageLatitude));
        List<List<Building>> groups = new ArrayList<>();
        split(buildings, SAMPLE_SIZE, longitudeScale, groups);

        List<Sample> samples = new ArrayList<>();
        for (List<Building> group : groups) {
            double x = group.stream().mapToDouble(Building::longitude).average().orElseThrow();
            double y = group.stream().mapToDouble(Building::latitude).average().orElseThrow();
            var representative = group.stream().min(Comparator
                    .comparingDouble((Building b) -> Math.hypot((b.longitude() - x) * longitudeScale, b.latitude() - y))
                    .thenComparingLong(Building::id)).orElseThrow();
            samples.add(new Sample(code + "-national-" + (samples.size() + 1),
                    new Point(BigDecimal.valueOf(representative.latitude()), BigDecimal.valueOf(representative.longitude())),
                    group.size()));
        }
        if (samples.stream().map(Sample::position).distinct().count() != SAMPLE_SIZE) return List.of();
        return List.copyOf(samples);
    }

    private static void split(List<Building> buildings, int count, double longitudeScale,
                              List<List<Building>> groups) {
        if (count == 1) {
            groups.add(buildings);
            return;
        }
        var longitude = buildings.stream().mapToDouble(Building::longitude).summaryStatistics();
        var latitude = buildings.stream().mapToDouble(Building::latitude).summaryStatistics();
        var order = (longitude.getMax() - longitude.getMin()) * longitudeScale >= latitude.getMax() - latitude.getMin()
                ? Comparator.comparingDouble(Building::longitude).thenComparingDouble(Building::latitude)
                : Comparator.comparingDouble(Building::latitude).thenComparingDouble(Building::longitude);
        var sorted = buildings.stream().sorted(order.thenComparingLong(Building::id)).toList();
        int left = count / 2;
        int cut = buildings.size() * left / count;
        split(sorted.subList(0, cut), left, longitudeScale, groups);
        split(sorted.subList(cut, sorted.size()), count - left, longitudeScale, groups);
    }

    @PreDestroy
    void close() {
        workers.shutdownNow();
    }

    record Building(long id, double longitude, double latitude) {}
    private record CachedSamples(List<Sample> points, Instant expiresAt) {}
}
