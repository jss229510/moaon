package com.housing.domain.recommendation.service;

import com.housing.domain.recommendation.dto.NeighborhoodRecommendationRequest.BuildingType;
import com.housing.domain.recommendation.service.CentumCandidateCatalog.Neighborhood;
import com.housing.domain.recommendation.service.CentumCandidateCatalog.Point;
import com.housing.domain.recommendation.service.MolitRentClient.RentTransaction;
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
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Optional;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Resolves public rental transaction parcel addresses without guessing an unavailable location. */
@Component
final class KakaoAddressClient {
    private static final String ADDRESS_URL = "https://dapi.kakao.com/v2/local/search/address.json";
    private static final Pattern LOT_NUMBER = Pattern.compile("^(산\\s*)?([0-9]{1,4})(?:-([0-9]{1,4}))?$");
    private static final int MAX_CACHED_ADDRESSES = 1024;
    private static final Duration MATCH_TTL = Duration.ofHours(24);
    private static final Duration NO_MATCH_TTL = Duration.ofMinutes(10);

    private final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(3)).build();
    private final String apiKey;
    private final ObjectMapper mapper;
    private final Map<String, CachedAddress> cache = new LinkedHashMap<>(16, 0.75f, true);

    KakaoAddressClient(@Value("${KAKAO_REST_API_KEY:}") String apiKey, ObjectMapper mapper) {
        this.apiKey = apiKey.strip();
        this.mapper = mapper;
    }

    Optional<ResolvedAddress> resolve(Neighborhood neighborhood, BuildingType buildingType, RentTransaction transaction)
            throws IOException, InterruptedException {
        AddressQuery query = addressQuery(neighborhood, buildingType, transaction);
        if (query == null) return Optional.empty();
        String cacheKey = query.regionCode() + "|" + query.address();
        synchronized (cache) {
            CachedAddress previous = cache.get(cacheKey);
            if (previous != null && Instant.now().isBefore(previous.expiresAt())) return previous.result();
        }

        if (apiKey.isEmpty()) throw new IOException("Kakao REST API key is not configured");
        URI uri = URI.create(ADDRESS_URL + "?query=" + URLEncoder.encode(query.address(), StandardCharsets.UTF_8)
                + "&analyze_type=exact&size=30");
        HttpRequest request = HttpRequest.newBuilder(uri)
                .header("Authorization", "KakaoAK " + apiKey)
                .header("Accept", "application/json")
                .timeout(Duration.ofSeconds(5)).GET().build();
        HttpResponse<byte[]> response;
        try {
            response = http.send(request, HttpResponse.BodyHandlers.ofByteArray());
        } catch (IOException exception) {
            throw new IOException("Kakao address request failed", exception);
        }
        if (response.statusCode() != 200) {
            throw new IOException("Kakao address API returned HTTP " + response.statusCode());
        }

        Optional<ResolvedAddress> result = readAddress(response.body(), query);
        Duration ttl = result.isPresent() ? MATCH_TTL : NO_MATCH_TTL;
        synchronized (cache) {
            cache.put(cacheKey, new CachedAddress(result, Instant.now().plus(ttl)));
            if (cache.size() > MAX_CACHED_ADDRESSES) cache.remove(cache.keySet().iterator().next());
        }
        return result;
    }

    static AddressQuery addressQuery(Neighborhood neighborhood, BuildingType buildingType, RentTransaction transaction) {
        if (buildingType == null || buildingType == BuildingType.DETACHED_OR_MULTI_HOUSEHOLD
                || neighborhood.province() == null || neighborhood.district() == null
                || transaction.lotNumber() == null || transaction.neighborhood() == null) return null;
        String regionCode = neighborhood.regionCode();
        String districtCode = transaction.districtCode();
        if (regionCode == null || !regionCode.matches("[0-9]{10}")
                || districtCode == null || !districtCode.matches("[0-9]{5}")
                || !regionCode.startsWith(districtCode)
                || !neighborhood.name().equals(NeighborhoodRentAggregator.neighborhoodKey(transaction.neighborhood()))) {
            return null;
        }

        Matcher lot = LOT_NUMBER.matcher(transaction.lotNumber().strip());
        if (!lot.matches()) return null;
        int main = Integer.parseInt(lot.group(2));
        int sub = lot.group(3) == null ? 0 : Integer.parseInt(lot.group(3));
        if (main == 0) return null;
        boolean mountain = lot.group(1) != null;
        String normalizedLot = (mountain ? "산" : "") + main + (sub == 0 ? "" : "-" + sub);
        String legalAddress = transaction.neighborhood().strip().replaceAll("\\s+", " ") + " " + normalizedLot;
        String fullAddress = neighborhood.province() + " " + neighborhood.district() + " " + legalAddress;
        return new AddressQuery(regionCode, legalAddress, fullAddress, main, sub, mountain);
    }

    Optional<ResolvedAddress> readAddress(byte[] body, AddressQuery query) throws IOException {
        JsonNode documents;
        try {
            documents = mapper.readTree(body).path("documents");
        } catch (JacksonException exception) {
            throw new IOException("Invalid Kakao address JSON response", exception);
        }
        if (!documents.isArray()) throw new IOException("Kakao address response has no address list");

        ResolvedAddress match = null;
        for (JsonNode document : documents) {
            JsonNode address = document.path("address");
            String code = address.path("b_code").stringValue("");
            String addressName = address.path("address_name").stringValue("").strip().replaceAll("\\s+", " ");
            String normalizedAddress = addressName.replaceAll("산\\s+(?=[0-9])", "산");
            if (!code.matches("[0-9]{10}") || !code.startsWith(query.regionCode().substring(0, 8))
                    || !normalizedAddress.endsWith(" " + query.legalAddress())
                    || !Integer.toString(query.main()).equals(address.path("main_address_no").stringValue(""))
                    || !(query.sub() == 0 ? "" : Integer.toString(query.sub())).equals(address.path("sub_address_no").stringValue(""))
                    || !(query.mountain() ? "Y" : "N").equals(address.path("mountain_yn").stringValue(""))) continue;

            Point coordinates;
            try {
                BigDecimal latitude = new BigDecimal(address.path("y").stringValue(""));
                BigDecimal longitude = new BigDecimal(address.path("x").stringValue(""));
                if (latitude.abs().compareTo(BigDecimal.valueOf(90)) > 0
                        || longitude.abs().compareTo(BigDecimal.valueOf(180)) > 0) continue;
                coordinates = new Point(latitude, longitude);
            } catch (NumberFormatException exception) {
                continue;
            }
            String roadAddress = document.path("road_address").path("address_name").stringValue("").strip();
            ResolvedAddress candidate = new ResolvedAddress(addressName, roadAddress.isEmpty() ? null : roadAddress,
                    code, coordinates);
            // A parcel must identify one position; ambiguous search results stay unverified.
            if (match != null && (match.position().latitude().compareTo(coordinates.latitude()) != 0
                    || match.position().longitude().compareTo(coordinates.longitude()) != 0)) return Optional.empty();
            match = candidate;
        }
        return Optional.ofNullable(match);
    }

    record AddressQuery(String regionCode, String legalAddress, String address, int main, int sub, boolean mountain) {}
    record ResolvedAddress(String lotAddress, String roadAddress, String regionCode, Point position) {}
    private record CachedAddress(Optional<ResolvedAddress> result, Instant expiresAt) {}
}
