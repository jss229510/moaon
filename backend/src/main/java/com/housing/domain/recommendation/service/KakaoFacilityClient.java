/** 카카오 시설 외부 서비스를 호출합니다. */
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
import java.util.Arrays;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

/** Looks up supported facilities near a neighborhood point. */
@Component
final class KakaoFacilityClient {
    private static final String LOCAL_SEARCH = "https://dapi.kakao.com/v2/local/search/";
    private static final int SEARCH_RADIUS_METERS = 3000;
    private static final int MAX_FACILITIES = 3;

    private static final Set<String> GENERAL_HOUSEHOLD_CATEGORIES = Set.of("다이소", "다이클로", "종합생활용품점", "생활잡화");
    private static final Set<String> CULTURAL_CATEGORIES = Set.of(
            "영화관", "공연장", "공연장,연극극장", "전시관", "미술관", "박물관", "기념관", "문화원");
    private static final Set<String> NON_MEAL_CATEGORIES = Set.of(
            "술집", "유흥주점", "호프,요리주점", "주점", "간식", "제과,베이커리", "카페");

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

        Map<String, Facility> places = new LinkedHashMap<>();
        search(origin, search, preference, context, places);
        if (preference == Preference.PARK) {
            search(origin, keyword("산책로"), preference, context, places);
        }
        if (preference == Preference.HOUSEHOLD_GOODS_STORE) {
            try {
                // Distance sorting can crowd general stores out of the first keyword page.
                search(origin, keyword("다이소"), preference, context, places);
            } catch (IOException exception) {
                if (places.isEmpty()) throw exception;
            }
        }
        return nearest(places);
    }

    private void search(Point origin, String search, Preference preference, PreferenceContext context,
                        Map<String, Facility> places) throws IOException, InterruptedException {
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
        collectFacilities(response.body(), preference, context, places);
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
            case PC_BANG -> keyword("PC방");
            case GYM -> keyword("헬스장");
            case LIBRARY -> keyword("도서관");
            case CULTURAL_FACILITY -> "category.json?category_group_code=CT1";
            case CAFE -> "category.json?category_group_code=CE7";
            case RESTAURANT -> "category.json?category_group_code=FD6";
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
        Map<String, Facility> places = new LinkedHashMap<>();
        collectFacilities(body, preference, context, places);
        return nearest(places);
    }

    private void collectFacilities(byte[] body, Preference preference, PreferenceContext context,
                                   Map<String, Facility> places) throws IOException {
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
        for (JsonNode document : documents) {
            String category = document.path("category_name").stringValue("");
            String leafCategory = category.substring(category.lastIndexOf('>') + 1).strip();
            if (preference == Preference.PARK
                    && !leafCategory.endsWith("공원") && !leafCategory.equals("산책로")) {
                continue;
            }
            String name = document.path("place_name").stringValue("").strip();
            if (!matchesFacilityType(preference, name, category)) {
                continue;
            }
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
                String id = document.path("id").stringValue("");
                String key = preference == Preference.PARK || id.isBlank()
                        ? name + "|" + latitude.stripTrailingZeros().toPlainString() + "|" + longitude.stripTrailingZeros().toPlainString()
                        : id;
                places.putIfAbsent(key, new Facility(name, new Point(latitude, longitude), distance));
            } catch (NumberFormatException exception) {
                // Incomplete place coordinates cannot be used to look up a walking route.
            }
        }
    }

    private static List<Facility> nearest(Map<String, Facility> places) {
        return places.values().stream().sorted(Comparator.comparingInt(Facility::straightLineMeters))
                .limit(MAX_FACILITIES).toList();
    }

    private static boolean matchesFacilityType(Preference preference, String name, String category) {
        return switch (preference) {
            case HOUSEHOLD_GOODS_STORE -> {
                List<String> parts = categoryParts(category);
                yield parts.contains("생활용품점")
                        && (parts.stream().anyMatch(GENERAL_HOUSEHOLD_CATEGORIES::contains)
                            || (parts.get(parts.size() - 1).equals("생활용품점")
                                && (name.startsWith("DC마트 ") || name.equals("DC마트")
                                    || name.startsWith("DC클럽 ") || name.equals("DC클럽"))));
            }
            case PC_BANG -> categoryParts(category).contains("게임방,PC방")
                    && !name.contains("오락실")
                    && (name.toUpperCase(java.util.Locale.ROOT).contains("PC")
                        || name.contains("피시") || name.contains("피씨"));
            case LIBRARY -> categoryParts(category).contains("도서관");
            case CULTURAL_FACILITY -> {
                List<String> parts = categoryParts(category);
                yield !parts.contains("도서관") && parts.stream().anyMatch(CULTURAL_CATEGORIES::contains);
            }
            case RESTAURANT -> {
                List<String> parts = categoryParts(category);
                yield parts.get(0).equals("음식점") && parts.size() > 1
                        && parts.stream().noneMatch(NON_MEAL_CATEGORIES::contains);
            }
            default -> true;
        };
    }

    private static List<String> categoryParts(String category) {
        return Arrays.stream(category.split(">", -1)).map(String::strip).toList();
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
