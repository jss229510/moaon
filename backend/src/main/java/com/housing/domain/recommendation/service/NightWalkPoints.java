package com.housing.domain.recommendation.service;

import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.EnumMap;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.zip.GZIPInputStream;

/**
 * 밤길 확인용 방범 시설(공개 보안등, 생활방범·다목적 CCTV) 위치입니다.
 * 생활환경 선호와 별개인 참고 정보라 동네 순위 점수에는 쓰지 않습니다.
 * 자료 파일은 maru-ai/scripts/build_night_walk_points.py 로 전국 표준데이터 CSV에서 만듭니다.
 */
final class NightWalkPoints {
    /** 동네 대표 지점에서 시설을 세는 반경입니다. */
    static final int RADIUS_METERS = 500;
    /** 이 반경 안에 해당 종류가 하나도 없으면 공개 자료가 빠진 곳으로 보고 미확인(null)으로 둡니다. */
    static final int DATA_PRESENCE_RADIUS_METERS = 1000;

    private static final double CELL_DEGREES = 0.01;
    private static final double METERS_PER_LATITUDE_DEGREE = 110_574;
    private static final double METERS_PER_LONGITUDE_DEGREE_AT_EQUATOR = 111_320;

    enum Kind {
        SECURITY_LIGHT("L"), CRIME_PREVENTION_CCTV("P"), MULTI_PURPOSE_CCTV("M");

        private final String code;

        Kind(String code) {
            this.code = code;
        }
    }

    private final Map<Kind, Map<Long, float[]>> cells;
    private final Map<Kind, Integer> counts;
    private final Map<String, String> sources;

    private NightWalkPoints(Map<Kind, Map<Long, float[]>> cells, Map<Kind, Integer> counts, Map<String, String> sources) {
        this.cells = cells;
        this.counts = counts;
        this.sources = sources;
    }

    static NightWalkPoints empty() {
        return new NightWalkPoints(new EnumMap<>(Kind.class), new EnumMap<>(Kind.class), new HashMap<>());
    }

    /** 자료 파일이 없거나 읽을 수 없으면 빈 자료로 시작해 화면에 미확인으로 보여 줍니다. */
    static NightWalkPoints loadResource(String path) {
        try (InputStream source = NightWalkPoints.class.getResourceAsStream(path)) {
            return source == null ? empty() : load(new GZIPInputStream(source));
        } catch (IOException | RuntimeException exception) {
            return empty();
        }
    }

    /**
     * 한 줄에 종류(L 보안등, P 생활방범 CCTV, M 다목적 CCTV), 위도, 경도를 탭으로 구분해 읽습니다.
     * "#source" 줄은 자료 출처 설명입니다(L은 보안등, C는 CCTV).
     */
    static NightWalkPoints load(InputStream source) throws IOException {
        Map<Kind, Map<Long, FloatList>> building = new EnumMap<>(Kind.class);
        Map<Kind, Integer> counts = new EnumMap<>(Kind.class);
        Map<String, String> sources = new HashMap<>();
        try (BufferedReader reader = new BufferedReader(new InputStreamReader(source, StandardCharsets.UTF_8))) {
            String line;
            while ((line = reader.readLine()) != null) {
                if (line.isBlank()) continue;
                String[] fields = line.split("\t", -1);
                if (fields[0].equals("#source") && fields.length >= 3) {
                    sources.put(fields[1].strip(), fields[2].strip());
                    continue;
                }
                if (line.startsWith("#") || fields.length < 3) continue;
                Kind kind = kindOf(fields[0]);
                if (kind == null) continue;
                double latitude;
                double longitude;
                try {
                    latitude = Double.parseDouble(fields[1]);
                    longitude = Double.parseDouble(fields[2]);
                } catch (NumberFormatException ignored) {
                    continue;
                }
                if (!inKorea(latitude, longitude)) continue;
                building.computeIfAbsent(kind, ignored -> new HashMap<>())
                        .computeIfAbsent(cellKey(latitude, longitude), ignored -> new FloatList())
                        .add((float) latitude, (float) longitude);
                counts.merge(kind, 1, Integer::sum);
            }
        }
        Map<Kind, Map<Long, float[]>> cells = new EnumMap<>(Kind.class);
        building.forEach((kind, byCell) -> {
            Map<Long, float[]> packed = new HashMap<>(byCell.size() * 2);
            byCell.forEach((key, values) -> packed.put(key, values.toArray()));
            cells.put(kind, packed);
        });
        return new NightWalkPoints(cells, counts, sources);
    }

    int size(Kind kind) {
        return counts.getOrDefault(kind, 0);
    }

    /** 보안등은 "L", CCTV는 "C" 출처 설명입니다. */
    String source(String code) {
        return sources.get(code);
    }

    /**
     * 대표 지점 반경 500m 안의 시설 위치 수입니다. 같은 좌표는 자료를 만들 때 한 곳으로 합쳤습니다.
     * 1km 안에 같은 종류가 하나도 없으면 자료가 빠진 곳으로 보고 null을 돌려줍니다.
     */
    Integer countNear(Kind kind, double latitude, double longitude) {
        return countNearAny(latitude, longitude, kind);
    }

    /**
     * 여러 종류를 합친 위치 수입니다. 종류가 달라도 좌표가 같으면 한 곳으로 셉니다.
     * 고른 종류 모두 1km 안에 자료가 없으면 null입니다.
     */
    Integer countNearAny(double latitude, double longitude, Kind... kinds) {
        double longitudeScale = METERS_PER_LONGITUDE_DEGREE_AT_EQUATOR * Math.cos(Math.toRadians(latitude));
        Set<Long> within = new HashSet<>();
        boolean present = false;
        for (Kind kind : kinds) {
            Map<Long, float[]> index = cells.get(kind);
            if (index == null) continue;
            for (long key : cellsAround(latitude, longitude, DATA_PRESENCE_RADIUS_METERS)) {
                float[] points = index.get(key);
                if (points == null) continue;
                for (int i = 0; i < points.length; i += 2) {
                    double north = (points[i] - latitude) * METERS_PER_LATITUDE_DEGREE;
                    double east = (points[i + 1] - longitude) * longitudeScale;
                    double meters = Math.hypot(north, east);
                    if (meters > DATA_PRESENCE_RADIUS_METERS) continue;
                    present = true;
                    if (meters <= RADIUS_METERS) {
                        within.add(((long) Float.floatToIntBits(points[i]) << 32)
                                | (Float.floatToIntBits(points[i + 1]) & 0xffffffffL));
                    }
                }
            }
        }
        return present ? within.size() : null;
    }

    private static List<Long> cellsAround(double latitude, double longitude, int radiusMeters) {
        double latitudeSpan = radiusMeters / METERS_PER_LATITUDE_DEGREE;
        double longitudeSpan = radiusMeters
                / (METERS_PER_LONGITUDE_DEGREE_AT_EQUATOR * Math.cos(Math.toRadians(latitude)));
        long minRow = (long) Math.floor((latitude - latitudeSpan) / CELL_DEGREES);
        long maxRow = (long) Math.floor((latitude + latitudeSpan) / CELL_DEGREES);
        long minColumn = (long) Math.floor((longitude - longitudeSpan) / CELL_DEGREES);
        long maxColumn = (long) Math.floor((longitude + longitudeSpan) / CELL_DEGREES);
        List<Long> keys = new ArrayList<>();
        for (long row = minRow; row <= maxRow; row++) {
            for (long column = minColumn; column <= maxColumn; column++) {
                keys.add(row * 100_000L + column);
            }
        }
        return keys;
    }

    private static long cellKey(double latitude, double longitude) {
        return (long) Math.floor(latitude / CELL_DEGREES) * 100_000L + (long) Math.floor(longitude / CELL_DEGREES);
    }

    private static boolean inKorea(double latitude, double longitude) {
        return latitude >= 32 && latitude <= 39.5 && longitude >= 124 && longitude <= 132.5;
    }

    private static Kind kindOf(String code) {
        for (Kind kind : Kind.values()) {
            if (kind.code.equals(code)) return kind;
        }
        return null;
    }

    private static final class FloatList {
        private float[] values = new float[8];
        private int size;

        void add(float latitude, float longitude) {
            if (size + 2 > values.length) values = Arrays.copyOf(values, values.length * 2);
            values[size++] = latitude;
            values[size++] = longitude;
        }

        float[] toArray() {
            return Arrays.copyOf(values, size);
        }
    }
}
