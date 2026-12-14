/** 카카오 자동차 이동 외부 서비스를 호출합니다. */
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
import java.util.OptionalInt;

/** Fetches the current estimated drive time from a neighborhood to the workplace. */
@Component
final class KakaoDrivingClient {
    private static final String DIRECTIONS_URL = "https://apis-navi.kakaomobility.com/v1/directions";
    private final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(3)).build();
    private final ObjectMapper mapper;
    private final String apiKey;

    KakaoDrivingClient(@Value("${KAKAO_REST_API_KEY:}") String apiKey, ObjectMapper mapper) {
        this.apiKey = apiKey.strip();
        this.mapper = mapper;
    }

    OptionalInt findMinutes(Point origin, Point destination) throws IOException, InterruptedException {
        if (apiKey.isEmpty()) {
            return OptionalInt.empty();
        }
        URI uri = URI.create(DIRECTIONS_URL + "?origin=" + coordinate(origin)
                + "&destination=" + coordinate(destination) + "&summary=true");
        HttpRequest request = HttpRequest.newBuilder(uri)
                .header("Authorization", "KakaoAK " + apiKey)
                .header("Accept", "application/json")
                .timeout(Duration.ofSeconds(5))
                .GET().build();

        HttpResponse<byte[]> response;
        try {
            response = http.send(request, HttpResponse.BodyHandlers.ofByteArray());
        } catch (IOException exception) {
            throw new IOException("Kakao driving request failed");
        }
        if (response.statusCode() != 200) {
            throw new IOException("Kakao driving API returned HTTP " + response.statusCode());
        }
        return readMinutes(response.body());
    }

    OptionalInt readMinutes(byte[] body) throws IOException {
        JsonNode routes;
        try {
            routes = mapper.readTree(body).path("routes");
        } catch (JacksonException exception) {
            throw new IOException("Invalid Kakao driving JSON response");
        }
        if (!routes.isArray()) {
            throw new IOException("Kakao driving response has no route list");
        }
        for (JsonNode route : routes) {
            JsonNode code = route.path("result_code");
            if (!code.isIntegralNumber()) {
                throw new IOException("Invalid Kakao driving route result");
            }
            if (code.asInt() == 0) {
                JsonNode duration = route.path("summary").path("duration");
                if (!duration.isIntegralNumber() || !duration.canConvertToInt() || duration.asInt() < 0) {
                    throw new IOException("Invalid Kakao driving duration");
                }
                return OptionalInt.of((int) ((duration.asInt() + 59L) / 60));
            }
        }
        return OptionalInt.empty();
    }

    private static String coordinate(Point point) {
        return point.longitude().toPlainString() + "," + point.latitude().toPlainString();
    }
}
