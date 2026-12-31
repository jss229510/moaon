package com.housing.domain.recommendation.service;

import com.housing.domain.recommendation.dto.NeighborhoodRecommendationRequest.*;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.ObjectMapper;
import java.util.List;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;

class RentalExampleDistrictTest {
    @Test void searchesAcrossDongsWithinOneDistrictAndEnforcesRentLimit() throws Exception {
        var rents = mock(MolitRentClient.class);
        when(rents.fetchWithinDeadline(any(), eq("28237"), any(), anyLong())).thenReturn(List.of(
                new MolitRentClient.RentTransaction("갈산동", 5000000, 600000),
                new MolitRentClient.RentTransaction("부평동", 5000000, 500000),
                new MolitRentClient.RentTransaction("갈산동", 5000000, 610000)));
        var service = new RentalExampleService(rents, mock(KakaoAddressClient.class), null, null, null, null, new ObjectMapper());
        var housing = new HousingConditions(LeaseType.MONTHLY, BuildingType.APARTMENT, null, null, null, 600000L, null, null);
        var req = new RentalExampleService.Request(null, housing, null, null, null, null, null, 6);
        var result = service.search(req, "인천광역시 부평구");
        assertThat(result.listings()).extracting(RentalExampleService.Listing::monthlyRentWon)
                .containsExactlyInAnyOrder(500000L, 600000L);
        assertThatThrownBy(() -> service.search(req, "중구")).isInstanceOf(IllegalArgumentException.class);
    }
}
