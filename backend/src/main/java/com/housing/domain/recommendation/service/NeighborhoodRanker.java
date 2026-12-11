/*
 * Ranks eligible neighborhoods using verified living-environment criteria.
 * Candidates that still need review receive a separate reference ranking.
 * Every candidate in a group must have data for a criterion before it can affect that group's scores.
 */
package com.housing.domain.recommendation.service;

import com.housing.domain.recommendation.dto.NeighborhoodRecommendationRequest.Preference;
import com.housing.domain.recommendation.dto.NeighborhoodRecommendationResponse.CandidateStatus;
import com.housing.domain.recommendation.dto.NeighborhoodRecommendationResponse.ScoreReason;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.Set;

import static com.housing.domain.recommendation.dto.NeighborhoodRecommendationResponse.CandidateStatus.MATCHED;
import static com.housing.domain.recommendation.dto.NeighborhoodRecommendationResponse.CandidateStatus.NEEDS_REVIEW;

final class NeighborhoodRanker {


    private NeighborhoodRanker() {
    }

    static Ranking rank(List<RankingCandidate> candidates, Set<Preference> preferences) {
        return rank(candidates, preferences, List.of(), Map.of());
    }

    static Ranking rank(List<RankingCandidate> candidates, Set<Preference> preferences,
                        List<Preference> preferenceOrder, Map<Preference, Integer> maxWalkMinutes) {
        Set<Preference> selected = preferences == null ? Set.of() : preferences;
        List<RankingCandidate> matched = candidates.stream()
                .filter(candidate -> candidate.status() == MATCHED)
                .toList();
        List<RankingCandidate> needsReview = candidates.stream()
                .filter(candidate -> candidate.status() == NEEDS_REVIEW)
                .toList();
        return new Ranking(
                rankGroup(matched, selected, preferenceOrder, maxWalkMinutes),
                rankGroup(needsReview, selected, preferenceOrder, maxWalkMinutes));
    }

    private static RankedGroup rankGroup(List<RankingCandidate> candidates, Set<Preference> preferences,
                                         List<Preference> preferenceOrder, Map<Preference, Integer> maxWalkMinutes) {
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
            double satisfiedWeight = 0;
            double weightedWalkMinutes = 0;
            double walkingWeight = 0;
            for (Preference preference : comparablePreferences) {
                int minutes = candidate.walkingMinutes().get(preference);
                Integer target = maxWalkMinutes.get(preference);
                boolean satisfied = target == null || minutes <= target;
                int orderIndex = comparableOrder.indexOf(preference);
                double weight = orderIndex < 0 ? unrankedWeight : criteriaCount - orderIndex;
                String explanation = "선호 시설까지 도보 " + minutes + "분";
                if (target != null) {
                    explanation += " · 최대 " + target + "분 " + (satisfied ? "이내" : "초과");
                }
                reasons.add(new ScoreReason(preference.name(), satisfied ? 100 : 0, explanation));
                if (satisfied) {
                    satisfiedWeight += weight;
                    if (target != null) {
                        weightedWalkMinutes += minutes * weight;
                        walkingWeight += weight;
                    }
                }
            }
            int totalScore = (int) Math.round(100 * satisfiedWeight / weightSum);
            double tieWalkMinutes = walkingWeight == 0 ? Double.POSITIVE_INFINITY : weightedWalkMinutes / walkingWeight;
            scored.add(new ScoredCandidate(candidate.regionCode(), totalScore, tieWalkMinutes, List.copyOf(reasons)));
        }

        Comparator<ScoredCandidate> rankingOrder = Comparator.comparingInt(ScoredCandidate::totalScore).reversed()
                .thenComparingDouble(ScoredCandidate::tieWalkMinutes);
        scored.sort(rankingOrder.thenComparing(ScoredCandidate::regionCode));
        List<RankedCandidate> ranked = new ArrayList<>(scored.size());
        int rank = 1;
        for (int i = 0; i < scored.size(); i++) {
            ScoredCandidate candidate = scored.get(i);
            // Candidates share a rank when both the score and walking tie-break match.
            if (i > 0 && rankingOrder.compare(candidate, scored.get(i - 1)) != 0) {
                rank = i + 1;
            }
            ranked.add(new RankedCandidate(candidate.regionCode(), rank, candidate.totalScore(), candidate.reasons()));
        }
        return new RankedGroup(List.copyOf(ranked), excludedCriteria);
    }

    private static boolean isKnown(Integer minutes) {
        return minutes != null && minutes >= 0;
    }
    record RankingCandidate(String regionCode, CandidateStatus status, Map<Preference, Integer> walkingMinutes) {
        RankingCandidate(String regionCode, CandidateStatus status, Integer commuteMinutes,
                         Long monthlyHousingCostWon, Map<Preference, Integer> walkingMinutes) {
            this(regionCode, status, walkingMinutes);
        }
    }

    record Ranking(RankedGroup confirmed, RankedGroup reference) {
    }

    record RankedGroup(List<RankedCandidate> candidates, List<String> excludedCriteria) {
    }

    record RankedCandidate(String regionCode, int rank, int totalScore, List<ScoreReason> reasons) {
    }

    private record ScoredCandidate(String regionCode, int totalScore, double tieWalkMinutes,
                                   List<ScoreReason> reasons) {
    }
}
