package com.housing.domain.recommendation.service;

import com.housing.domain.recommendation.dto.NeighborhoodRecommendationRequest.Preference;
import com.housing.domain.recommendation.dto.NeighborhoodRecommendationRequest.PreferenceContext;
import com.housing.domain.recommendation.service.CentumCandidateCatalog.Point;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

import java.io.IOException;
import java.math.BigDecimal;
import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;

/** Looks up supported facilities near a neighborhood point. */
@Component
final class KakaoFacilityClient {
    private static final String LOCAL_SEARCH = "https://dapi.kakao.com/v2/local/search/";
    private static final int SEARCH_RADIUS_METERS = 3000;
    private static final int MAX_FACILITIES = 3;

    private final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(3)).build();
    private final String apiKey;
    private final ObjectMapper mapper;

    KakaoFacilityClient(@Value("${KAKAO_REST_API_KEY:}") String apiKey, ObjectMapper mapper) {
        this.apiKey = apiKey.strip();
        this.mapper = mapper;
    }

    List<Facility> findNearby(Point origin, Preference preference) throws IOException, InterruptedException {
        return findNearby(origin, preference, null);
    }

    List<Facility> findNearby(Point origin, Preference preference, PreferenceContext context)
            throws IOException, InterruptedException {
        String search = searchPath(preference, context);
        if (apiKey.isEmpty() || search == null) {
            return List.of();
        }

        URI uri = URI.create(LOCAL_SEARCH + search + "&x=" + origin.longitude().toPlainString()
                + "&y=" + origin.latitude().toPlainString() + "&radius=" + SEARCH_RADIUS_METERS
                + "&sort=distance&size=15");
        HttpRequest request = HttpRequest.newBuilder(uri).header("Authorization", "KakaoAK " + apiKey)
                .header("Accept", "application/json").timeout(Duration.ofSeconds(5)).GET().build();
        HttpResponse<byte[]> response;
        try {
            response = http.send(request, HttpResponse.BodyHandlers.ofByteArray());
        } catch (IOException exception) {
            throw new IOException("Kakao facility request failed");
        }
        if (response.statusCode() != 200) {
            throw new IOException("Kakao facility API returned HTTP " + response.statusCode());
        }
        return readFacilities(response.body(), preference, context);
    }

    private static String searchPath(Preference preference, PreferenceContext context) {
        if (context != null) {
            switch (context) {
                case CONVENIENCE_STORE_ON_COMMUTE, PHARMACY_ON_COMMUTE, PHARMACY_OPEN_WEEKENDS,
                        LONG_WEEKEND_WALK, DOG_WALK:
                    // A nearby point cannot establish route access, opening hours, or park suitability.
                    return null;
                default:
                    break;
            }
        }

        String target = contextKeyword(context);
        return switch (preference) {
            case PARK -> keyword("공원");
            case CONVENIENCE_STORE -> "category.json?category_group_code=CS2";
            case CLINIC -> target == null ? "category.json?category_group_code=HP8"
                    : keyword(target) + "&category_group_code=HP8";
            case STATION_ACCESS -> target == null ? "category.json?category_group_code=SW8"
                    : keyword(target) + "&category_group_code=SW8";
            case PHARMACY -> "category.json?category_group_code=PM9";
            case HOUSEHOLD_GOODS_STORE -> keyword("생활용품점");
            case GROCERY_STORE -> keyword("슈퍼마켓");
            case LAUNDROMAT -> keyword("코인세탁소");
            case GYM -> keyword("헬스장");
            case LIBRARY -> keyword("도서관");
            case CULTURAL_FACILITY -> keyword("문화시설");
            default -> null;
        };
    }

    private static String contextKeyword(PreferenceContext context) {
        if (context == null) {
            return null;
        }
        return switch (context) {
            case BUSAN_LINE_1 -> "부산1호선";
            case BUSAN_LINE_2 -> "부산2호선";
            case DONGHAE_LINE -> "동해선";
            case INTERNAL_MEDICINE -> "내과";
            case DENTISTRY -> "치과";
            case OTOLARYNGOLOGY -> "이비인후과";
            default -> null;
        };
    }

    private static String keyword(String query) {
        return "keyword.json?query=" + URLEncoder.encode(query, StandardCharsets.UTF_8);
    }

    List<Facility> readFacilities(byte[] body, Preference preference, PreferenceContext context) throws IOException {
        JsonNode documents;
        try {
            documents = mapper.readTree(body).path("documents");
        } catch (JacksonException exception) {
            throw new IOException("Invalid Kakao facility JSON response");
        }
        if (!documents.isArray()) {
            throw new IOException("Kakao facility response has no place list");
        }

        String target = contextKeyword(context);
        List<Facility> places = new ArrayList<>();
        for (JsonNode document : documents) {
            String category = document.path("category_name").stringValue("");
            String leafCategory = category.substring(category.lastIndexOf('>') + 1).strip();
            if (preference == Preference.PARK && !leafCategory.endsWith("공원")) {
                continue;
            }
            String name = document.path("place_name").stringValue("").strip();
            if (target != null && !matchesContext(name, category, leafCategory, preference, target)) {
                continue;
            }
            int distance = document.path("distance").asInt(-1);
            if (name.isEmpty() || distance < 0 || distance > SEARCH_RADIUS_METERS) {
                continue;
            }
            try {
                BigDecimal latitude = new BigDecimal(document.path("y").stringValue(""));
                BigDecimal longitude = new BigDecimal(document.path("x").stringValue(""));
                places.add(new Facility(name, new Point(latitude, longitude), distance));
            } catch (NumberFormatException exception) {
                // Incomplete place coordinates cannot be used to look up a walking route.
            }
        }
        return places.stream().sorted(Comparator.comparingInt(Facility::straightLineMeters))
                .limit(MAX_FACILITIES).toList();
    }

    private static boolean matchesContext(String name, String category, String leafCategory,
                                          Preference preference, String target) {
        if (preference == Preference.STATION_ACCESS) {
            return name.replaceAll("\\s+", "").contains(target) || category.replaceAll("\\s+", "").contains(target);
        }
        return leafCategory.equals(target) || name.endsWith(target + "의원") || name.endsWith(target + "병원");
    }

    record Facility(String name, Point position, int straightLineMeters) {
    }
}
