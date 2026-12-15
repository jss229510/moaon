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
        Map<String, List<RentTransaction>> byNeighborhood = comparable(districtTransactions, leaseType).stream()
                .collect(Collectors.groupingBy(transaction -> neighborhoodKey(transaction.neighborhood())));

        Map<String, HousingEstimate> estimates = new HashMap<>();
        byNeighborhood.forEach((neighborhood, transactions) ->
                estimates.put(neighborhood, estimate(transactions, leaseType)));
        return Map.copyOf(estimates);
    }

    /** 시·군·구 전체 거래를 하나로 묶은 시세입니다. 비교할 거래가 없으면 null입니다. */
    static HousingEstimate summarizeDistrict(List<RentTransaction> districtTransactions, LeaseType leaseType) {
        List<RentTransaction> transactions = comparable(districtTransactions, leaseType);
        return transactions.isEmpty() ? null : estimate(transactions, leaseType);
    }

    /**
     * 국토부 자료는 읍·면 지역을 "금천면 석전리"처럼 리까지 붙여 돌려줍니다.
     * 후보 동네는 읍·면 단위라서 첫 단어가 읍·면이면 그 이름으로 묶습니다.
     */
    static String neighborhoodKey(String name) {
        String trimmed = name.strip();
        int space = trimmed.indexOf(' ');
        if (space > 0) {
            String head = trimmed.substring(0, space);
            if (head.endsWith("읍") || head.endsWith("면")) return head;
        }
        return trimmed;
    }

    private static List<RentTransaction> comparable(List<RentTransaction> transactions, LeaseType leaseType) {
        boolean monthly = leaseType == LeaseType.MONTHLY;
        return transactions.stream()
                .filter(transaction -> monthly ? transaction.monthlyRentWon() > 0
                        : transaction.monthlyRentWon() == 0 && transaction.depositWon() > 0)
                .toList();
    }

    private static HousingEstimate estimate(List<RentTransaction> transactions, LeaseType leaseType) {
        long[] deposits = transactions.stream().mapToLong(RentTransaction::depositWon).sorted().toArray();
        Long rent = leaseType == LeaseType.MONTHLY
                ? median(transactions.stream().mapToLong(RentTransaction::monthlyRentWon).sorted().toArray())
                : null;
        return new HousingEstimate(median(deposits), rent, transactions.size(), DataSource.RENTAL_TRANSACTIONS);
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
