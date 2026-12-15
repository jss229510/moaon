/*
 * 센텀시티역 출근 사례에서 백엔드가 비교할 후보 동네와 통근 기준점을 정의합니다.
 * 법정동 코드는 동네를 식별하고, 좌표는 이후 직선거리 계산과 경로 조회에 사용합니다.
 * 후보 필터링과 순위 계산은 추천 서비스에서 처리합니다.
 */
package com.housing.domain.recommendation.service;

import java.math.BigDecimal;
import java.util.List;

final class CentumCandidateCatalog {

    // 국가철도공단 부산 2호선 역 위치 자료의 센텀시티역 좌표입니다.
    // https://www.data.go.kr/data/15041166/fileData.do
    static final Point WORKPLACE = point("35.16892", "129.131764");

    // 기존 마루 화면에서 사용한 시연용 출발점입니다. 각 동네를 대표하는 통계값은 아닙니다.
    static final List<Neighborhood> NEIGHBORHOODS = List.of(
            new Neighborhood("2635010500", "우동", point("35.1638", "129.1460")),
            new Neighborhood("2635010400", "재송동", point("35.1851", "129.1241")),
            new Neighborhood("2650010400", "광안동", point("35.1587", "129.1117"))
    );

    private CentumCandidateCatalog() {
    }

    private static Point point(String latitude, String longitude) {
        return new Point(new BigDecimal(latitude), new BigDecimal(longitude));
    }

    record Point(BigDecimal latitude, BigDecimal longitude) {
    }

    record Neighborhood(String regionCode, String name, Point origin, String district, String province) {
        Neighborhood(String regionCode, String name, Point origin) {
            this(regionCode, name, origin, null, null);
        }

        /** 화면에는 시·도를 빼고 "나주시 빛가람동"처럼 시·군·구와 동만 보여 줍니다. */
        String displayName() {
            return district == null ? name : district + " " + name;
        }

        /** 전국 검색에서 다른 시·도의 같은 이름과 겹칠 때만 시·도까지 붙인 이름입니다. */
        String fullName() {
            return district == null ? name : province + " " + district + " " + name;
        }
    }
}
