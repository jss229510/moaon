/** 카카오 도보 외부 서비스를 호출합니다. */
package com.housing.domain.recommendation.service;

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

/** Fetches pedestrian route distance and travel time between two coordinates. */
@Component
final class KakaoWalkingClient {
    private static final String DIRECTIONS_URL = "https://dapi.kakao.com/v2/routing/walk";
    private static final Set<String> NO_ROUTE_STATUSES = Set.of("START_LINK_NOT_FOUND", "END_LINK_NOT_FOUND",
            "TOO_MANY_SEARCH_LINK", "TOO_FAR_AWAY", "ROUTE_RESULT_NOT_FOUND");

    private final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(3)).build();
    private final RouteQuotaCooldown quota = new RouteQuotaCooldown();
    private final String apiKey;
    private final ObjectMapper mapper;

    KakaoWalkingClient(@Value("${KAKAO_REST_API_KEY:}") String apiKey, ObjectMapper mapper) {
        this.apiKey = apiKey.strip();
        this.mapper = mapper;
    }

    Optional<WalkingRoute> findRoute(Point origin, Point destination) throws IOException, InterruptedException {
        if (apiKey.isEmpty()) {
            return Optional.empty();
        }
        quota.check();
        URI uri = URI.create(DIRECTIONS_URL + "?start_x=" + origin.longitude().toPlainString()
                + "&start_y=" + origin.latitude().toPlainString() + "&end_x=" + destination.longitude().toPlainString()
                + "&end_y=" + destination.latitude().toPlainString() + "&route_mode=SHORTEST");
        HttpRequest request = HttpRequest.newBuilder(uri).header("Authorization", "KakaoAK " + apiKey)
                .header("Accept", "application/json").timeout(Duration.ofSeconds(5)).GET().build();

        HttpResponse<byte[]> response;
        try {
            response = http.send(request, HttpResponse.BodyHandlers.ofByteArray());
        } catch (IOException exception) {
            throw new IOException("Kakao walking request failed");
        }
        quota.checkKakaoResponse(response.statusCode(), response.body(), mapper);
        if (response.statusCode() != 200) {
            throw new IOException("Kakao walking API returned HTTP " + response.statusCode());
        }
        return readRoute(response.body());
    }

    Optional<WalkingRoute> readRoute(byte[] body) throws IOException {
        JsonNode root;
        try {
            root = mapper.readTree(body);
        } catch (JacksonException exception) {
            throw new IOException("Invalid Kakao walking JSON response");
        }
        String status = root.path("status").stringValue("");
        if ("SAME_POINT".equals(status)) {
            return Optional.of(new WalkingRoute(0, 0));
        }
        if (NO_ROUTE_STATUSES.contains(status)) {
            return Optional.empty();
        }
        if (!status.isEmpty() && !"OK".equals(status)) {
            throw new IOException("Kakao walking API rejected the route request");
        }

        // The documented success example can also consist of the route without a status field.
        JsonNode properties = root.path("route").path("properties");
        int seconds = nonNegativeInt(properties.path("totalTime"));
        int distance = nonNegativeInt(properties.path("totalDistance"));
        return Optional.of(new WalkingRoute(seconds, distance));
    }

    private static int nonNegativeInt(JsonNode value) throws IOException {
        if (!value.isIntegralNumber() || !value.canConvertToInt() || value.asInt() < 0) {
            throw new IOException("Invalid Kakao walking route properties");
        }
        return value.asInt();
    }

    record WalkingRoute(int seconds, int distanceMeters) {
        int minutes() {
            return (int) ((seconds + 59L) / 60);
        }
    }
}
