/** 동네 임대료 데이터를 집계합니다. */
package com.housing.domain.recommendation.service;

import com.housing.domain.recommendation.dto.NeighborhoodRecommendationRequest.LeaseType;
import com.housing.domain.recommendation.dto.NeighborhoodRecommendationResponse.DataSource;
import com.housing.domain.recommendation.dto.NeighborhoodRecommendationResponse.HousingEstimate;
import com.housing.domain.recommendation.service.MolitRentClient.RentTransaction;

import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;

/** Summarizes comparable lease transactions within a single district. */
final class NeighborhoodRentAggregator {
    private NeighborhoodRentAggregator() {
    }

    static Map<String, HousingEstimate> summarize(List<RentTransaction> districtTransactions, LeaseType leaseType) {
        boolean monthly = leaseType == LeaseType.MONTHLY;
        Map<String, List<RentTransaction>> byNeighborhood = districtTransactions.stream()
                .filter(transaction -> monthly ? transaction.monthlyRentWon() > 0
                        : transaction.monthlyRentWon() == 0 && transaction.depositWon() > 0)
                .collect(Collectors.groupingBy(RentTransaction::neighborhood));

        Map<String, HousingEstimate> estimates = new HashMap<>();
        byNeighborhood.forEach((neighborhood, transactions) -> {
            long[] deposits = transactions.stream().mapToLong(RentTransaction::depositWon).sorted().toArray();
            Long rent = monthly
                    ? median(transactions.stream().mapToLong(RentTransaction::monthlyRentWon).sorted().toArray())
                    : null;
            estimates.put(neighborhood, new HousingEstimate(
                    median(deposits), rent, transactions.size(), DataSource.RENTAL_TRANSACTIONS));
        });
        return Map.copyOf(estimates);
    }

    private static long median(long[] sorted) {
        int middle = sorted.length / 2;
        long upper = sorted[middle];
        if (sorted.length % 2 == 1) {
            return upper;
        }
        long lower = sorted[middle - 1];
        return lower + (upper - lower) / 2;
    }
}
