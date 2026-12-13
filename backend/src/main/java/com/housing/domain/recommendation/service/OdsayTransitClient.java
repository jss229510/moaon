/** ODsay 대중교통 외부 서비스를 호출합니다. */
package com.housing.domain.recommendation.service;

import com.housing.domain.recommendation.dto.NeighborhoodRecommendationRequest.TransportMode;
import com.housing.domain.recommendation.service.CentumCandidateCatalog.Point;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

import java.io.IOException;
import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.Optional;
import java.util.Set;

/** Selects the fastest ODsay route that satisfies the requested transit mode. */
@Component
final class OdsayTransitClient {
    private static final String DIRECTIONS_URL = "https://api.odsay.com/v1/api/searchPubTransPathT";
    private static final int SUBWAY = 1;
    private static final int BUS = 2;
    private static final int MIXED = 3;
    private static final Set<Integer> NO_ROUTE_CODES = Set.of(3, 4, 5, 6, -98, -99);

    private final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(3)).build();
    private final RouteQuotaCooldown quota = new RouteQuotaCooldown();
    private final String apiKey;
    private final ObjectMapper mapper;

    OdsayTransitClient(@Value("${ODSAY_API_KEY:}") String apiKey, ObjectMapper mapper) {
        this.apiKey = apiKey.strip();
        this.mapper = mapper;
    }

    Optional<TransitRoute> findRoute(Point origin, Point destination, TransportMode mode)
            throws IOException, InterruptedException {
        int searchPathType = switch (mode) {
            case SUBWAY_ONLY -> SUBWAY;
            case BUS_ONLY -> BUS;
            case TRANSIT -> 0;
            case CAR -> throw new IllegalArgumentException("ODsay routing requires a transit mode");
        };
        if (apiKey.isEmpty()) {
            throw new IOException("ODsay transit API is not configured");
        }

        quota.check();
        URI uri = URI.create(DIRECTIONS_URL + "?SX=" + origin.longitude().toPlainString()
                + "&SY=" + origin.latitude().toPlainString() + "&EX=" + destination.longitude().toPlainString()
                + "&EY=" + destination.latitude().toPlainString() + "&SearchType=0&SearchPathType=" + searchPathType
                + "&apiKey=" + URLEncoder.encode(apiKey, StandardCharsets.UTF_8));
        HttpRequest request = HttpRequest.newBuilder(uri).header("Accept", "application/json")
                .timeout(Duration.ofSeconds(5)).GET().build();
        HttpResponse<byte[]> response;
        try {
            response = http.send(request, HttpResponse.BodyHandlers.ofByteArray());
        } catch (IOException exception) {
            throw new IOException("ODsay transit request failed");
        }
        if (response.statusCode() == 429) {
            throw quota.exceeded();
        }
        if (response.statusCode() != 200) {
            throw new IOException("ODsay transit API returned HTTP " + response.statusCode());
        }
        return readRoute(response.body(), mode);
    }

    Optional<TransitRoute> readRoute(byte[] body, TransportMode mode) throws IOException {
        JsonNode root;
        try {
            root = mapper.readTree(body);
        } catch (JacksonException exception) {
            throw new IOException("Invalid ODsay transit JSON response");
        }
        JsonNode error = root.path("error");
        if (!error.isMissingNode() && !error.isNull()) {
            JsonNode firstError = error.isArray() ? error.path(0) : error;
            int code = firstError.path("code").asInt(0);
            if (code == 429) {
                throw quota.exceeded();
            }
            if (NO_ROUTE_CODES.contains(code)) {
                return Optional.empty();
            }
            throw new IOException("ODsay transit API error code " + code);
        }
        JsonNode paths = root.path("result").path("path");
        if (!paths.isArray()) {
            throw new IOException("ODsay transit response has no route list");
        }

        TransitRoute best = null;
        for (JsonNode path : paths) {
            int type = path.path("pathType").asInt(0);
            boolean allowed = switch (mode) {
                case SUBWAY_ONLY -> type == SUBWAY;
                case BUS_ONLY -> type == BUS;
                case TRANSIT -> type == SUBWAY || type == BUS || type == MIXED;
                case CAR -> false;
            };
            if (!allowed) {
                continue;
            }
            JsonNode time = path.path("info").path("totalTime");
            if (!time.isIntegralNumber() || !time.canConvertToInt() || time.asInt() <= 0) {
                throw new IOException("Invalid ODsay transit duration");
            }
            if (best == null || time.asInt() < best.minutes()) {
                best = new TransitRoute(time.asInt(), countTransfers(path.path("subPath")));
            }
        }
        return Optional.ofNullable(best);
    }

    private static Integer countTransfers(JsonNode legs) {
        int boardings = 0;
        for (JsonNode leg : legs) {
            int type = leg.path("trafficType").asInt(0);
            if (type == SUBWAY || type == BUS) {
                boardings++;
            }
        }
        return boardings == 0 ? null : boardings - 1;
    }

    record TransitRoute(int minutes, Integer transfers) {
    }
}
