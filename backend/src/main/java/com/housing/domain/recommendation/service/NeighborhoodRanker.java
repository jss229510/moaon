/** 동네 후보의 순위를 계산합니다. */
package com.housing.domain.recommendation.service;

import com.housing.domain.recommendation.dto.NeighborhoodRecommendationRequest.Preference;
import com.housing.domain.recommendation.dto.NeighborhoodRecommendationResponse.CandidateStatus;
import com.housing.domain.recommendation.dto.NeighborhoodRecommendationResponse.ScoreReason;

import com.housing.domain.recommendation.service.ResidentialWalkingSampler.Observation;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.EnumMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

import static com.housing.domain.recommendation.dto.NeighborhoodRecommendationResponse.CandidateStatus.MATCHED;
import static com.housing.domain.recommendation.dto.NeighborhoodRecommendationResponse.CandidateStatus.NEEDS_REVIEW;

final class NeighborhoodRanker {

    /** 사용자가 도보 목표를 정하지 않았을 때 적용하는 시설별 기본 목표(분)입니다. */
    static final Map<Preference, Integer> DEFAULT_TARGET_MINUTES = defaultTargets();

    private NeighborhoodRanker() {
    }

    static Ranking rank(List<RankingCandidate> candidates, Set<Preference> preferences,
                        List<Preference> preferenceOrder) {
        List<RankingCandidate> matched = candidates.stream().filter(candidate -> candidate.status() == MATCHED).toList();
        List<RankingCandidate> needsReview = candidates.stream()
                .filter(candidate -> candidate.status() == NEEDS_REVIEW).toList();
        return new Ranking(rankGroup(matched, preferences, preferenceOrder, true),
                rankGroup(needsReview, preferences, preferenceOrder, false));
    }

    static Coverage summarize(List<Observation> observations, int targetMinutes) {
        int measured = 0;
        int fulfilled = 0;
        int measuredWeight = 0;
        int fulfilledWeight = 0;
        long fulfilledWeightedSeconds = 0;
        for (Observation observation : observations) {
            if (observation.route() == null) continue;
            int weight = observation.sample().representedBuildings();
            int seconds = observation.route().seconds();
            measured++;
            measuredWeight += weight;
            if (seconds <= targetMinutes * 60L) {
                fulfilled++;
                fulfilledWeight += weight;
                fulfilledWeightedSeconds += (long) seconds * weight;
            }
        }
        return new Coverage(observations.size(), measured, fulfilled, measuredWeight, fulfilledWeight,
                fulfilledWeightedSeconds, targetMinutes);
    }

    static int targetMinutes(Preference preference, Map<Preference, Integer> maxWalkMinutes) {
        Integer target = maxWalkMinutes.get(preference);
        if (target != null && target > 0) {
            return target;
        }
        return DEFAULT_TARGET_MINUTES.getOrDefault(preference, 10);
    }

    private static RankedGroup rankGroup(List<RankingCandidate> candidates, Set<Preference> preferences,
                                         List<Preference> preferenceOrder, boolean assignRanks) {
        if (candidates.isEmpty()) {
            return new RankedGroup(List.of(), List.of());
        }

        List<Preference> scoringPreferences = preferences.stream()
                .filter(preference -> preference != Preference.QUIET_AT_NIGHT)
                .sorted()
                .toList();
        List<Preference> comparablePreferences = scoringPreferences.stream()
                .filter(preference -> candidates.stream().allMatch(
                        candidate -> candidate.areaScores().containsKey(preference) || isComparable(candidate.coverage().get(preference))))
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
            double weightedWalkSeconds = 0;
            double walkedWeight = 0;
            for (Preference preference : comparablePreferences) {
                int orderIndex = comparableOrder.indexOf(preference);
                double weight = orderIndex < 0 ? unrankedWeight : criteriaCount - orderIndex;
                double appliedWeight = weight / weightSum;
                AreaScore areaScore = candidate.areaScores().get(preference);
                if (areaScore != null) {
                    weightedScore += areaScore.value() * weight;
                    reasons.add(new ScoreReason(preference.name(), (int) Math.round(areaScore.value()), areaScore.explanation(), appliedWeight));
                    continue;
                }
                Coverage coverage = candidate.coverage().get(preference);
                double score = 100.0 * coverage.fulfilledWeight() / coverage.measuredWeight();
                weightedScore += score * weight;
                if (coverage.fulfilledWeight() > 0) {
                    weightedWalkSeconds += (double) coverage.fulfilledWeightedSeconds() / coverage.fulfilledWeight() * weight;
                    walkedWeight += weight;
                }
                reasons.add(new ScoreReason(preference.name(), (int) Math.round(score),
                        "도보 %d분 이내 · 확인 %d/%d곳 · 충족 %d곳 · 건물 수 가중"
                                .formatted(coverage.targetMinutes(), coverage.measured(), coverage.total(), coverage.fulfilled()),
                        appliedWeight));
            }
            int totalScore = (int) Math.round(weightedScore / weightSum);
            double averageWalkSeconds = walkedWeight == 0 ? Double.POSITIVE_INFINITY : weightedWalkSeconds / walkedWeight;
            scored.add(new ScoredCandidate(candidate.regionCode(), totalScore, averageWalkSeconds,
                    candidate.commuteMinutes(), List.copyOf(reasons)));
        }

        // 동점 처리: ① 화면에 보이는 정수 점수 ② 가중 평균 도보시간 ③ 편도 통근시간. 모두 같으면 공동 순위입니다.
        Comparator<ScoredCandidate> rankingOrder = Comparator.comparingInt(ScoredCandidate::totalScore).reversed()
                .thenComparingDouble(ScoredCandidate::averageWalkSeconds)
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

    private static boolean isComparable(Coverage coverage) {
        return coverage != null && coverage.total() > 0 && coverage.measured() * 5 >= coverage.total() * 4;
    }

    private static Map<Preference, Integer> defaultTargets() {
        Map<Preference, Integer> targets = new EnumMap<>(Preference.class);
        targets.put(Preference.CONVENIENCE_STORE, 5);
        targets.put(Preference.PHARMACY, 5);
        targets.put(Preference.STATION_ACCESS, 10);
        targets.put(Preference.BUS_STOP, 10);
        targets.put(Preference.HOUSEHOLD_GOODS_STORE, 10);
        targets.put(Preference.GROCERY_STORE, 10);
        targets.put(Preference.LAUNDROMAT, 10);
        targets.put(Preference.PC_BANG, 10);
        targets.put(Preference.CLINIC, 10);
        targets.put(Preference.PARK, 10);
        targets.put(Preference.GYM, 10);
        targets.put(Preference.CAFE, 10);
        targets.put(Preference.RESTAURANT, 10);
        targets.put(Preference.LIBRARY, 15);
        targets.put(Preference.CULTURAL_FACILITY, 15);
        return Map.copyOf(targets);
    }

    record Coverage(int total, int measured, int fulfilled, int measuredWeight, int fulfilledWeight,
                    long fulfilledWeightedSeconds, int targetMinutes) {}

    record AreaScore(double value, String explanation) {}

    record RankingCandidate(String regionCode, CandidateStatus status, Integer commuteMinutes,
                            Map<Preference, Coverage> coverage, Map<Preference, AreaScore> areaScores) {
        RankingCandidate(String regionCode, CandidateStatus status, Integer commuteMinutes,
                         Map<Preference, Coverage> coverage) {
            this(regionCode, status, commuteMinutes, coverage, Map.of());
        }
    }

    record Ranking(RankedGroup confirmed, RankedGroup reference) {
    }

    record RankedGroup(List<RankedCandidate> candidates, List<String> excludedCriteria) {
    }

    /** 참고 후보 그룹에서는 rank가 null입니다. */
    record RankedCandidate(String regionCode, Integer rank, int totalScore, List<ScoreReason> reasons) {
    }

    private record ScoredCandidate(String regionCode, int totalScore, double averageWalkSeconds,
                                   Integer commuteMinutes, List<ScoreReason> reasons) {
    }
}
