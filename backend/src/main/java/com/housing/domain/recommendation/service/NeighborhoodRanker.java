/*
 * 통근 조건으로 걸러진 동네를 생활환경 선호만으로 점수화해 순위를 매깁니다.
 * - 순위 대상(MATCHED): 실제 경로로 통근 상한 이내가 확인된 동네. 순위와 점수를 함께 계산합니다.
 * - 참고 후보(NEEDS_REVIEW): 통근시간을 확인하지 못한 동네. 점수만 계산하고 순위는 붙이지 않습니다.
 * 통근시간은 점수에 넣지 않고, 점수와 도보시간이 모두 같을 때만 동점을 가르는 데 씁니다.
 * 한 그룹 안의 모든 동네에 값이 있는 선호만 그 그룹의 점수에 반영합니다.
 */
package com.housing.domain.recommendation.service;

import com.housing.domain.recommendation.dto.NeighborhoodRecommendationRequest.Preference;
import com.housing.domain.recommendation.dto.NeighborhoodRecommendationResponse.CandidateStatus;
import com.housing.domain.recommendation.dto.NeighborhoodRecommendationResponse.ScoreReason;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.EnumMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

import static com.housing.domain.recommendation.dto.NeighborhoodRecommendationResponse.CandidateStatus.MATCHED;
import static com.housing.domain.recommendation.dto.NeighborhoodRecommendationResponse.CandidateStatus.NEEDS_REVIEW;

final class NeighborhoodRanker {

    /** 목표 초과 후 0점이 되기까지 허용하는 최소 구간(분)입니다. */
    static final int MIN_TOLERANCE_MINUTES = 10;

    /** 사용자가 도보 목표를 정하지 않았을 때 적용하는 시설별 기본 목표(분)입니다. */
    static final Map<Preference, Integer> DEFAULT_TARGET_MINUTES = defaultTargets();

    private NeighborhoodRanker() {
    }

    static Ranking rank(List<RankingCandidate> candidates, Set<Preference> preferences) {
        return rank(candidates, preferences, List.of(), Map.of());
    }

    static Ranking rank(List<RankingCandidate> candidates, Set<Preference> preferences,
                        List<Preference> preferenceOrder, Map<Preference, Integer> maxWalkMinutes) {
        Set<Preference> selected = preferences == null ? Set.of() : preferences;
        List<Preference> order = preferenceOrder == null ? List.of() : preferenceOrder;
        Map<Preference, Integer> targets = maxWalkMinutes == null ? Map.of() : maxWalkMinutes;
        List<RankingCandidate> matched = candidates.stream()
                .filter(candidate -> candidate.status() == MATCHED)
                .toList();
        List<RankingCandidate> needsReview = candidates.stream()
                .filter(candidate -> candidate.status() == NEEDS_REVIEW)
                .toList();
        return new Ranking(
                rankGroup(matched, selected, order, targets, true),
                rankGroup(needsReview, selected, order, targets, false));
    }

    /**
     * 목표 이내면 100점, 목표를 넘으면 0점 시점까지 선형으로 감소합니다.
     * 0점 시점 = 목표 + max(목표, 10분). 예: 목표 10분 → 20분에 0점(12분 80점), 목표 5분 → 15분에 0점(8분 70점).
     */
    static double itemScore(int minutes, int targetMinutes) {
        if (minutes <= targetMinutes) {
            return 100;
        }
        int tolerance = Math.max(targetMinutes, MIN_TOLERANCE_MINUTES);
        double over = minutes - targetMinutes;
        return Math.max(0, 100 * (tolerance - over) / tolerance);
    }

    static int targetMinutes(Preference preference, Map<Preference, Integer> maxWalkMinutes) {
        Integer target = maxWalkMinutes.get(preference);
        if (target != null && target > 0) {
            return target;
        }
        return DEFAULT_TARGET_MINUTES.getOrDefault(preference, 10);
    }

    private static RankedGroup rankGroup(List<RankingCandidate> candidates, Set<Preference> preferences,
                                         List<Preference> preferenceOrder, Map<Preference, Integer> maxWalkMinutes,
                                         boolean assignRanks) {
        if (candidates.isEmpty()) {
            return new RankedGroup(List.of(), List.of());
        }

        List<Preference> scoringPreferences = preferences.stream()
                .filter(preference -> preference != Preference.QUIET_AT_NIGHT)
                .sorted()
                .toList();
        List<Preference> comparablePreferences = scoringPreferences.stream()
                .filter(preference -> candidates.stream().allMatch(
                        candidate -> isKnown(candidate.walkingMinutes().get(preference))))
                .toList();
        List<String> excludedCriteria = scoringPreferences.stream()
                .filter(preference -> !comparablePreferences.contains(preference))
                .map(Preference::name)
                .toList();
        if (comparablePreferences.isEmpty()) {
            return new RankedGroup(List.of(), excludedCriteria);
        }

        // 상세설계서 A안: n개 중 r위의 가중치는 (n - r + 1) / (1 + 2 + … + n)입니다.
        // 순서를 정하지 않은 항목은 남은 순위들의 평균 가중치를 나눠 받습니다.
        List<Preference> comparableOrder = preferenceOrder.stream()
                .filter(comparablePreferences::contains)
                .distinct()
                .toList();
        int criteriaCount = comparablePreferences.size();
        double weightSum = criteriaCount * (criteriaCount + 1) / 2.0;
        int unrankedCount = criteriaCount - comparableOrder.size();
        double unrankedWeight = (unrankedCount + 1) / 2.0;

        List<ScoredCandidate> scored = new ArrayList<>();
        for (RankingCandidate candidate : candidates) {
            List<ScoreReason> reasons = new ArrayList<>();
            double weightedScore = 0;
            double weightedWalkMinutes = 0;
            for (Preference preference : comparablePreferences) {
                int minutes = candidate.walkingMinutes().get(preference);
                int target = targetMinutes(preference, maxWalkMinutes);
                boolean defaultTarget = !maxWalkMinutes.containsKey(preference);
                double score = itemScore(minutes, target);
                int orderIndex = comparableOrder.indexOf(preference);
                double weight = orderIndex < 0 ? unrankedWeight : criteriaCount - orderIndex;
                weightedScore += score * weight;
                weightedWalkMinutes += minutes * weight;
                reasons.add(new ScoreReason(preference.name(), (int) Math.round(score),
                        explanation(minutes, target, defaultTarget)));
            }
            int totalScore = (int) Math.round(weightedScore / weightSum);
            double averageWalkMinutes = weightedWalkMinutes / weightSum;
            scored.add(new ScoredCandidate(candidate.regionCode(), totalScore, averageWalkMinutes,
                    candidate.commuteMinutes(), List.copyOf(reasons)));
        }

        // 동점 처리: ① 화면에 보이는 정수 점수 ② 가중 평균 도보시간 ③ 편도 통근시간. 모두 같으면 공동 순위입니다.
        Comparator<ScoredCandidate> rankingOrder = Comparator.comparingInt(ScoredCandidate::totalScore).reversed()
                .thenComparingDouble(ScoredCandidate::averageWalkMinutes)
                .thenComparing(ScoredCandidate::commuteMinutes, Comparator.nullsLast(Comparator.naturalOrder()));
        scored.sort(rankingOrder.thenComparing(ScoredCandidate::regionCode));
        List<RankedCandidate> ranked = new ArrayList<>(scored.size());
        int rank = 1;
        for (int i = 0; i < scored.size(); i++) {
            ScoredCandidate candidate = scored.get(i);
            if (i > 0 && rankingOrder.compare(candidate, scored.get(i - 1)) != 0) {
                rank = i + 1;
            }
            ranked.add(new RankedCandidate(candidate.regionCode(), assignRanks ? rank : null,
                    candidate.totalScore(), candidate.reasons()));
        }
        return new RankedGroup(List.copyOf(ranked), excludedCriteria);
    }

    private static String explanation(int minutes, int target, boolean defaultTarget) {
        String goal = "목표 " + target + "분" + (defaultTarget ? "(기본)" : "");
        if (minutes <= target) {
            return "선호 시설까지 도보 " + minutes + "분 · " + goal + " 이내";
        }
        return "선호 시설까지 도보 " + minutes + "분 · " + goal + "보다 " + (minutes - target) + "분 초과";
    }

    private static boolean isKnown(Integer minutes) {
        return minutes != null && minutes >= 0;
    }

    private static Map<Preference, Integer> defaultTargets() {
        Map<Preference, Integer> targets = new EnumMap<>(Preference.class);
        targets.put(Preference.CONVENIENCE_STORE, 5);
        targets.put(Preference.PHARMACY, 5);
        targets.put(Preference.STATION_ACCESS, 10);
        targets.put(Preference.HOUSEHOLD_GOODS_STORE, 10);
        targets.put(Preference.GROCERY_STORE, 10);
        targets.put(Preference.LAUNDROMAT, 10);
        targets.put(Preference.CLINIC, 10);
        targets.put(Preference.PARK, 10);
        targets.put(Preference.GYM, 10);
        targets.put(Preference.LIBRARY, 15);
        targets.put(Preference.CULTURAL_FACILITY, 15);
        return Map.copyOf(targets);
    }

    /** commuteMinutes는 점수에 쓰지 않고 동점 처리에만 씁니다. 확인하지 못했으면 null입니다. */
    record RankingCandidate(String regionCode, CandidateStatus status, Integer commuteMinutes,
                            Map<Preference, Integer> walkingMinutes) {
        RankingCandidate(String regionCode, CandidateStatus status, Map<Preference, Integer> walkingMinutes) {
            this(regionCode, status, null, walkingMinutes);
        }
    }

    record Ranking(RankedGroup confirmed, RankedGroup reference) {
    }

    record RankedGroup(List<RankedCandidate> candidates, List<String> excludedCriteria) {
    }

    /** 참고 후보 그룹에서는 rank가 null입니다. */
    record RankedCandidate(String regionCode, Integer rank, int totalScore, List<ScoreReason> reasons) {
    }

    private record ScoredCandidate(String regionCode, int totalScore, double averageWalkMinutes,
                                   Integer commuteMinutes, List<ScoreReason> reasons) {
    }
}
