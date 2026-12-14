package com.housing.domain.recommendation.service;

import com.housing.domain.recommendation.service.CentumCandidateCatalog.Neighborhood;
import com.housing.domain.recommendation.service.CentumCandidateCatalog.Point;
import java.io.IOException;
import java.io.InputStream;
import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

/** Loads the legal-area codes and representative commute origins for expanded search areas. */
final class RegionalCandidateCatalog {
    private final List<Neighborhood> candidates;

    private RegionalCandidateCatalog(List<Neighborhood> candidates) {
        this.candidates = List.copyOf(candidates);
    }

    static RegionalCandidateCatalog load(ObjectMapper mapper, InputStream source) throws IOException {
        if (source == null) {
            throw new IOException("Regional candidate catalog is missing");
        }
        JsonNode root = mapper.readTree(source);
        JsonNode entries = root == null ? null : root.path("candidates");
        if (entries == null || !entries.isArray() || entries.isEmpty()) {
            throw new IOException("Regional candidate catalog has no candidates");
        }

        List<Neighborhood> candidates = new ArrayList<>();
        Set<String> regionCodes = new HashSet<>();
        for (JsonNode entry : entries) {
            String regionCode = entry.path("regionCode").stringValue("");
            String name = entry.path("name").stringValue("").strip();
            String district = entry.path("district").stringValue("").strip();
            String province = entry.path("province").stringValue("").strip();
            if (!regionCode.matches("[0-9]{8}00") || name.isEmpty() || district.isEmpty() || province.isEmpty()
                    || !regionCodes.add(regionCode)) {
                throw new IOException("Invalid or duplicate candidate: " + regionCode);
            }

            BigDecimal latitude = readCoordinate(entry.path("latitude"), 90, regionCode);
            BigDecimal longitude = readCoordinate(entry.path("longitude"), 180, regionCode);
            candidates.add(new Neighborhood(regionCode, name, new Point(latitude, longitude), district, province));
        }
        return new RegionalCandidateCatalog(candidates);
    }

    List<Neighborhood> candidatesFor(String searchAreaCode) {
        if (searchAreaCode == null) return CentumCandidateCatalog.NEIGHBORHOODS;
        if ("ALL".equals(searchAreaCode)) return candidates;
        // Convert a legal ri code to its parent eup or myeon, the catalog's search unit.
        String prefix = searchAreaCode.length() == 10 ? searchAreaCode.substring(0, 8) : searchAreaCode;
        return candidates.stream().filter(candidate -> candidate.regionCode().startsWith(prefix)).toList();
    }

    private static BigDecimal readCoordinate(JsonNode value, int limit, String regionCode) throws IOException {
        if (!value.isNumber() || !Double.isFinite(value.doubleValue())) {
            throw new IOException("Invalid coordinate in regional catalog for " + regionCode);
        }
        BigDecimal coordinate = value.decimalValue();
        if (coordinate.abs().compareTo(BigDecimal.valueOf(limit)) > 0) {
            throw new IOException("Coordinate out of range in regional catalog for " + regionCode);
        }
        return coordinate;
    }
}
