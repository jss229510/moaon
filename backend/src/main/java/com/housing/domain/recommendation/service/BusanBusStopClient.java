/** 부산 버스 중지 외부 서비스를 호출합니다. */
package com.housing.domain.recommendation.service;

import com.housing.domain.recommendation.service.CentumCandidateCatalog.Point;
import com.housing.domain.recommendation.service.KakaoFacilityClient.Facility;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

import java.io.IOException;
import java.io.InputStream;
import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.Charset;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Set;
import java.util.regex.Pattern;
import java.util.stream.Collectors;

/** Matches the national stop coordinates to station IDs published by Busan BIMS. */
@Component
final class BusanBusStopClient {
    private static final Logger LOGGER = LoggerFactory.getLogger(BusanBusStopClient.class);
    private static final String BIMS = "https://bus.busan.go.kr/busanBIMS/mobile/webApp/page/busInfo/";
    private static final Charset BIMS_CHARSET = Charset.forName("MS949");
    private static final Pattern CHARSET = Pattern.compile("charset=([\\w-]+)", Pattern.CASE_INSENSITIVE);
    private static final Pattern ROUTE_LINK = Pattern.compile("find_line_info\\((\\d+),\\s*'([^']+)'\\)");
    private static final Pattern STOP_LINK = Pattern.compile("search_stationinfo\\('(\\d+)'\\)");
    private static final int MAX_CANDIDATES = 3;
    private static final int EARTH_RADIUS_METERS = 6_371_000;

    private final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(3)).build();
    private final List<BusStop> stops;
    private final int coverageRadiusMeters;

    BusanBusStopClient(ObjectMapper mapper) {
        try (InputStream input = getClass().getResourceAsStream("/busan-bus-stops.json")) {
            if (input == null) throw new IOException("Bus stop catalog missing");
            JsonNode catalog = mapper.readTree(input);
            coverageRadiusMeters = catalog.required("coverageRadiusMeters").asInt();
            var entries = new ArrayList<BusStop>();
            for (JsonNode node : catalog.required("stops")) {
                entries.add(new BusStop(node.required("id").asString(), node.required("name").asString(),
                        new Point(node.required("latitude").decimalValue(), node.required("longitude").decimalValue())));
            }
            stops = List.copyOf(entries);
        } catch (IOException | RuntimeException error) {
            throw new IllegalStateException("Bus stop catalog could not be loaded", error);
        }
    }

    Set<String> findRouteStopIds(String routeNumber) {
        try {
            String query = URLEncoder.encode(routeNumber, BIMS_CHARSET);
            String searchNumber = routeNumber.replace("(심야)", "");
            var links = ROUTE_LINK.matcher(loadPage("busNumbList.asp?keyword=" + searchNumber));
            while (links.find()) {
                if (!routeNumber.equals(links.group(2).strip())) continue;
                String route = loadPage("busNumbResult.asp?line_id=" + links.group(1) + "&line_name=" + query);
                return STOP_LINK.matcher(route).results()
                        .map(match -> "BSB" + match.group(1))
                        .collect(Collectors.toUnmodifiableSet());
            }
        } catch (IOException error) {
            LOGGER.warn("Busan bus route lookup failed");
        } catch (InterruptedException error) {
            Thread.currentThread().interrupt();
        }
        return Set.of();
    }

    List<Facility> findNearby(Point origin, String routeNumber, Set<String> routeStopIds) {
        if (routeNumber != null && routeStopIds.isEmpty()) return List.of();
        return stops.stream()
                .filter(stop -> routeNumber == null || routeStopIds.contains(stop.id()))
                .map(stop -> new Facility(stop.name() + (routeNumber == null ? "" : " · " + routeNumber + "번"),
                        stop.position(), distanceMeters(origin, stop.position())))
                .filter(stop -> stop.straightLineMeters() <= coverageRadiusMeters)
                .sorted(Comparator.comparingInt(Facility::straightLineMeters).thenComparing(Facility::name))
                .limit(MAX_CANDIDATES)
                .toList();
    }

    private String loadPage(String path) throws IOException, InterruptedException {
        HttpRequest request = HttpRequest.newBuilder(URI.create(BIMS + path))
                .header("Accept", "text/html").timeout(Duration.ofSeconds(5)).GET().build();
        var response = http.send(request, HttpResponse.BodyHandlers.ofByteArray());
        if (response.statusCode() != 200) throw new IOException("Busan BIMS lookup failed");
        String header = response.headers().firstValue("Content-Type").orElse("");
        var charset = CHARSET.matcher(header);
        Charset encoding = charset.find() && Charset.isSupported(charset.group(1))
                ? Charset.forName(charset.group(1)) : BIMS_CHARSET;
        return new String(response.body(), encoding);
    }

    private static int distanceMeters(Point from, Point to) {
        double lat1 = Math.toRadians(from.latitude().doubleValue());
        double lat2 = Math.toRadians(to.latitude().doubleValue());
        double deltaLon = Math.toRadians(to.longitude().subtract(from.longitude()).doubleValue());
        double latSin = Math.sin((lat2 - lat1) / 2);
        double lonSin = Math.sin(deltaLon / 2);
        double arc = latSin * latSin + Math.cos(lat1) * Math.cos(lat2) * lonSin * lonSin;
        return (int) Math.round(2 * EARTH_RADIUS_METERS * Math.asin(Math.sqrt(Math.min(arc, 1))));
    }

    private record BusStop(String id, String name, Point position) {}
}
