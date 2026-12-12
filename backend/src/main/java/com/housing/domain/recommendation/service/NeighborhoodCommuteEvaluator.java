/*
 * 동네 출발점에서 근무지까지의 직선거리를 계산하고 통근 조건의 충족 여부를 판정합니다.
 * 실제 이동시간은 선택한 교통수단으로 조회한 경로 결과를 사용합니다.
 * 상한 이내면 순위 대상(MATCHED), 상한 초과나 선택한 수단의 경로 없음은 제외(NOT_MATCHED),
 * 조회 한도·장애로 시간을 확인하지 못하면 참고 후보(NEEDS_REVIEW)로 판정합니다.
 * 도착 시각은 아직 조회에 반영하지 못하므로 안내만 하고 판정에는 쓰지 않습니다.
 */
package com.housing.domain.recommendation.service;

import com.housing.domain.recommendation.dto.NeighborhoodRecommendationRequest.CommuteConditions;
import com.housing.domain.recommendation.dto.NeighborhoodRecommendationResponse.CandidateStatus;
import com.housing.domain.recommendation.dto.NeighborhoodRecommendationResponse.CommuteLookupStatus;
import com.housing.domain.recommendation.dto.NeighborhoodRecommendationResponse.ConditionCheck;
import com.housing.domain.recommendation.service.CentumCandidateCatalog.Point;

import java.util.ArrayList;
import java.util.List;

import static com.housing.domain.recommendation.dto.NeighborhoodRecommendationResponse.CandidateStatus.MATCHED;
import static com.housing.domain.recommendation.dto.NeighborhoodRecommendationResponse.CandidateStatus.NEEDS_REVIEW;
import static com.housing.domain.recommendation.dto.NeighborhoodRecommendationResponse.CandidateStatus.NOT_MATCHED;

final class NeighborhoodCommuteEvaluator {

    private static final double EARTH_RADIUS_METERS = 6_371_000;

    private NeighborhoodCommuteEvaluator() {
    }

    // routeMinutes에는 요청한 교통수단의 편도 소요시간을 전달합니다. 경로를 확인하지 못하면 null입니다.
    static Evaluation evaluate(CommuteConditions conditions, Point origin, Integer routeMinutes) {
        return evaluate(conditions, origin, routeMinutes,
                routeMinutes == null ? CommuteLookupStatus.UNAVAILABLE : CommuteLookupStatus.AVAILABLE);
    }

    static Evaluation evaluate(CommuteConditions conditions, Point origin, Integer routeMinutes,
                               CommuteLookupStatus lookupStatus) {
        int distanceMeters = straightLineDistanceMeters(origin, conditions);
        List<ConditionCheck> checks = new ArrayList<>(3);

        Integer distanceLimit = conditions.maxStraightLineDistanceMeters();
        if (distanceLimit != null) {
            boolean withinLimit = distanceMeters <= distanceLimit;
            checks.add(new ConditionCheck("COMMUTE_DISTANCE", withinLimit ? MATCHED : NOT_MATCHED,
                    "직선거리 " + distanceMeters + "m / 상한 " + distanceLimit + "m"));
        }

        Integer timeLimit = conditions.maxCommuteMinutes();
        if (routeMinutes == null || routeMinutes < 0) {
            // 선택한 수단으로 경로가 없다는 응답은 통근 조건 미충족입니다. 한도 초과·장애는 다시 조회할 수 있습니다.
            boolean noRoute = lookupStatus == CommuteLookupStatus.NO_ROUTE;
            checks.add(new ConditionCheck("COMMUTE_TIME", noRoute ? NOT_MATCHED : NEEDS_REVIEW,
                    noRoute ? "선택한 교통수단으로 조회된 통근 경로가 없어요."
                            : "선택한 교통수단의 통근시간을 확인하지 못했어요."));
        } else if (timeLimit != null) {
            boolean withinLimit = routeMinutes <= timeLimit;
            checks.add(new ConditionCheck("COMMUTE_TIME", withinLimit ? MATCHED : NOT_MATCHED,
                    "편도 " + routeMinutes + "분 / 상한 " + timeLimit + "분"));
        }

        CandidateStatus status = MATCHED;
        for (ConditionCheck check : checks) {
            if (check.status() == NOT_MATCHED) {
                status = NOT_MATCHED;
                break;
            }
            if (check.status() == NEEDS_REVIEW) {
                status = NEEDS_REVIEW;
            }
        }

        // 경로의 소요시간만으로는 특정 시각에 도착할 수 있는지 알 수 없어 안내만 남깁니다.
        if (conditions.arriveBy() != null) {
            checks.add(new ConditionCheck("ARRIVAL_TIME", NEEDS_REVIEW,
                    "요청한 시각까지 도착할 수 있는지는 아직 확인하지 못했어요."));
        }

        return new Evaluation(distanceMeters, status, List.copyOf(checks));
    }

    private static int straightLineDistanceMeters(Point origin, CommuteConditions conditions) {
        double originLatitude = Math.toRadians(origin.latitude().doubleValue());
        double workplaceLatitude = Math.toRadians(conditions.workplaceLatitude().doubleValue());
        double deltaLongitude = Math.toRadians(
                conditions.workplaceLongitude().subtract(origin.longitude()).doubleValue());

        // 하버사인 공식으로 지표면을 따라 잰 직선거리를 구합니다.
        double halfLatitudeSine = Math.sin((workplaceLatitude - originLatitude) / 2);
        double halfLongitudeSine = Math.sin(deltaLongitude / 2);
        double haversine = halfLatitudeSine * halfLatitudeSine
                + Math.cos(originLatitude) * Math.cos(workplaceLatitude)
                * halfLongitudeSine * halfLongitudeSine;
        double distance = 2 * EARTH_RADIUS_METERS * Math.asin(Math.sqrt(Math.min(1, haversine)));

        // 미터 단위로 올림해 화면에 표시하는 거리와 상한 판정에 같은 값을 사용합니다.
        return (int) Math.ceil(distance);
    }

    record Evaluation(int straightLineDistanceMeters, CandidateStatus status,
                      List<ConditionCheck> checks) {
    }
}
