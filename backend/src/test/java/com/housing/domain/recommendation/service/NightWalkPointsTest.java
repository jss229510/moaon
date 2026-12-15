package com.housing.domain.recommendation.service;

import com.housing.domain.recommendation.service.NightWalkPoints.Kind;
import org.junit.jupiter.api.Test;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;

import static org.junit.jupiter.api.Assertions.*;

class NightWalkPointsTest {

    private static NightWalkPoints load(String text) throws IOException {
        return NightWalkPoints.load(new ByteArrayInputStream(text.getBytes(StandardCharsets.UTF_8)));
    }

    @Test
    void readsKindsSourcesAndSkipsBrokenRows() throws IOException {
        NightWalkPoints points = load("""
                # night-walk-points v1
                #source\tL\t보안등 자료
                #source\tC\tCCTV 자료
                L\t35.163800\t129.146000
                L\tx\t129.146000
                L\t10.0\t10.0
                Z\t35.1\t129.1
                P\t35.165000\t129.146000
                M\t35.166000\t129.146000
                """);

        assertEquals(1, points.size(Kind.SECURITY_LIGHT));
        assertEquals(1, points.size(Kind.CRIME_PREVENTION_CCTV));
        assertEquals(1, points.size(Kind.MULTI_PURPOSE_CCTV));
        assertEquals("보안등 자료", points.source("L"));
        assertEquals("CCTV 자료", points.source("C"));
    }

    @Test
    void countsLocationsWithin500MetersOfTheRepresentativePoint() throws IOException {
        NightWalkPoints points = load("""
                L\t35.163800\t129.146000
                L\t35.167000\t129.146000
                L\t35.170000\t129.146000
                P\t35.165000\t129.146000
                """);

        // 위도 0.0032도는 약 354m, 0.0062도는 약 686m입니다.
        assertEquals(2, points.countNear(Kind.SECURITY_LIGHT, 35.1638, 129.146));
        assertEquals(1, points.countNear(Kind.CRIME_PREVENTION_CCTV, 35.1638, 129.146));
        // CCTV에서 약 720m 떨어진 곳: 반경 500m 안에는 없지만 1km 안에 자료가 있어 0곳입니다.
        assertEquals(0, points.countNear(Kind.CRIME_PREVENTION_CCTV, 35.1590, 129.1430));
    }

    @Test
    void reportsMissingDataWhenNothingOfThatKindIsNearby() throws IOException {
        NightWalkPoints points = load("L\t35.163800\t129.146000\n");

        assertNull(points.countNear(Kind.SECURITY_LIGHT, 35.0, 126.7));
        assertNull(points.countNear(Kind.MULTI_PURPOSE_CCTV, 35.1638, 129.146));
        assertNull(NightWalkPoints.empty().countNear(Kind.SECURITY_LIGHT, 35.1638, 129.146));
        assertNull(NightWalkPoints.loadResource("/does-not-exist.tsv.gz")
                .countNear(Kind.SECURITY_LIGHT, 35.1638, 129.146));
    }

    @Test
    void combinesCctvKindsAndCountsSharedCoordinatesOnce() throws IOException {
        NightWalkPoints points = load("""
                P\t35.163800\t129.146000
                M\t35.163800\t129.146000
                M\t35.164500\t129.146000
                """);

        assertEquals(2, points.countNearAny(35.1638, 129.146, Kind.CRIME_PREVENTION_CCTV, Kind.MULTI_PURPOSE_CCTV));
        assertNull(points.countNearAny(35.0, 126.7, Kind.CRIME_PREVENTION_CCTV, Kind.MULTI_PURPOSE_CCTV));
    }
}
