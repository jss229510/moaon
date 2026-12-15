package com.housing.domain.recommendation.service;

import com.housing.domain.recommendation.dto.NeighborhoodRecommendationRequest.LeaseType;
import com.housing.domain.recommendation.service.MolitRentClient.RentTransaction;
import org.junit.jupiter.api.Test;

import java.util.List;

import static org.junit.jupiter.api.Assertions.*;

class NeighborhoodRentAggregatorTest {

    @Test
    void groupsVillageLevelNamesUnderTheirEupOrMyeon() {
        assertEquals("금천면", NeighborhoodRentAggregator.neighborhoodKey("금천면 석전리"));
        assertEquals("남평읍", NeighborhoodRentAggregator.neighborhoodKey(" 남평읍 교원리 "));
        assertEquals("빛가람동", NeighborhoodRentAggregator.neighborhoodKey("빛가람동"));
        // 읍·면이 아닌 이름은 그대로 둡니다.
        assertEquals("충무로1가 일부", NeighborhoodRentAggregator.neighborhoodKey("충무로1가 일부"));

        var estimates = NeighborhoodRentAggregator.summarize(List.of(
                new RentTransaction("금천면 석전리", 5_000_000, 400_000),
                new RentTransaction("금천면 오강리", 3_000_000, 300_000),
                new RentTransaction("빛가람동", 10_000_000, 500_000)), LeaseType.MONTHLY);

        assertEquals(2, estimates.get("금천면").transactionCount());
        assertEquals(350_000L, estimates.get("금천면").medianMonthlyRentWon());
        assertNull(estimates.get("금천면 석전리"));
    }

    @Test
    void summarizesTheWholeDistrictForTheChosenLeaseType() {
        var transactions = List.of(
                new RentTransaction("빛가람동", 10_000_000, 500_000),
                new RentTransaction("송월동", 20_000_000, 300_000),
                new RentTransaction("금천면 석전리", 50_000_000, 0));

        var monthly = NeighborhoodRentAggregator.summarizeDistrict(transactions, LeaseType.MONTHLY);
        assertEquals(2, monthly.transactionCount());
        assertEquals(400_000L, monthly.medianMonthlyRentWon());

        var jeonse = NeighborhoodRentAggregator.summarizeDistrict(transactions, LeaseType.JEONSE);
        assertEquals(1, jeonse.transactionCount());
        assertEquals(50_000_000L, jeonse.medianDepositWon());

        assertNull(NeighborhoodRentAggregator.summarizeDistrict(List.of(), LeaseType.MONTHLY));
    }
}
