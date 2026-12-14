/** 카카오 대중교통 외부 서비스를 호출합니다. */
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
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.Optional;
import java.util.Set;

@Component
final class KakaoTransitClient {
    private static final String DIRECTIONS_URL = "https://dapi.kakao.com/v2/routing/publictraffic";
    private static final Set<String> NO_ROUTE = Set.of("NO_RESULTS", "STARTNODES_NULL", "ENDNODES_NULL");

    private final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(3)).build();
    private final RouteQuotaCooldown quota = new RouteQuotaCooldown();
    private final String apiKey;
    private final ObjectMapper mapper;

    KakaoTransitClient(@Value("${KAKAO_REST_API_KEY:}") String apiKey, ObjectMapper mapper) {
        this.apiKey = apiKey.strip();
        this.mapper = mapper;
    }

    Optional<TransitRoute> findRoute(Point origin, Point destination, TransportMode mode)
            throws IOException, InterruptedException {
        if (apiKey.isEmpty()) {
            throw new IOException("Kakao transit API is not configured");
        }
        quota.check();
        URI uri = URI.create(DIRECTIONS_URL + "?start_x=" + origin.longitude().toPlainString()
                + "&start_y=" + origin.latitude().toPlainString() + "&end_x=" + destination.longitude().toPlainString()
                + "&end_y=" + destination.latitude().toPlainString());
        HttpRequest request = HttpRequest.newBuilder(uri)
                .header("Authorization", "KakaoAK " + apiKey)
                .header("Accept", "application/json").timeout(Duration.ofSeconds(5)).GET().build();
        HttpResponse<byte[]> response = http.send(request, HttpResponse.BodyHandlers.ofByteArray());
        quota.checkKakaoResponse(response.statusCode(), response.body(), mapper);
        if (response.statusCode() != 200) {
            throw new IOException("Kakao transit API returned HTTP " + response.statusCode());
        }
        return readRoute(response.body(), mode);
    }

    Optional<TransitRoute> readRoute(byte[] body, TransportMode mode) throws IOException {
        JsonNode root;
        try {
            root = mapper.readTree(body);
        } catch (JacksonException exception) {
            throw new IOException("Invalid Kakao transit JSON response");
        }
        String status = root.path("status").stringValue("");
        if (NO_ROUTE.contains(status)) {
            return Optional.empty();
        }
        if ("EQUAL_POINTS".equals(status)) {
            return Optional.of(new TransitRoute(0, 0));
        }
        JsonNode routes = root.path("routes");
        if (!"OK".equals(status) || !routes.isArray()) {
            throw new IOException("Invalid Kakao transit route response");
        }
        JsonNode best = null;
        for (JsonNode route : routes) {
            JsonNode properties = route.path("properties");
            String type = properties.path("type").stringValue("");
            boolean allowed = switch (mode) {
                case BUS_ONLY -> "BUS".equals(type);
                case SUBWAY_ONLY -> "SUBWAY".equals(type);
                case TRANSIT -> "BUS".equals(type) || "SUBWAY".equals(type) || "BUS_AND_SUBWAY".equals(type);
                case CAR -> false;
            };
            if (!allowed) {
                continue;
            }
            JsonNode time = properties.path("totalTime");
            if (!time.isIntegralNumber() || !time.canConvertToInt() || time.asInt() < 0) {
                throw new IOException("Invalid Kakao transit duration");
            }
            if (best == null || time.asInt() < best.path("totalTime").asInt()) {
                best = properties;
            }
        }
        if (best == null) {
            return Optional.empty();
        }
        JsonNode transfers = best.path("transfers");
        Integer transferCount = transfers.isIntegralNumber() && transfers.canConvertToInt() && transfers.asInt() >= 0
                ? transfers.asInt() : null;
        return Optional.of(new TransitRoute((int) ((best.path("totalTime").asInt() + 59L) / 60L), transferCount));
    }

    record TransitRoute(int minutes, Integer transfers) {
    }
}
