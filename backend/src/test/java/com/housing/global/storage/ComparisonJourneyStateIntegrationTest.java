/** 비교 이사 여정 상태 통합 동작을 검증합니다. */
package com.housing.global.storage;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.housing.domain.comparison.repository.ComparisonHistoryRepository;
import com.housing.domain.comparison.repository.ComparisonItemRepository;
import com.housing.domain.comparison.service.ComparisonStateSyncService;
import com.housing.domain.journey.repository.JourneyHomeRepository;
import com.housing.domain.journey.repository.JourneyHomeTaskRepository;
import com.housing.domain.journey.repository.JourneyPlanRepository;
import com.housing.domain.journey.repository.JourneyRegionRepository;
import com.housing.domain.journey.service.JourneyStateSyncService;
import com.housing.domain.user.entity.UserEntity;
import com.housing.domain.user.repository.UserRepository;
import jakarta.persistence.EntityManager;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.ObjectMapper;

@SpringBootTest @Transactional
class ComparisonJourneyStateIntegrationTest {
    @Autowired private UserRepository users;
    @Autowired private ComparisonStateSyncService comparisonSync;
    @Autowired private ComparisonHistoryRepository comparisons;
    @Autowired private ComparisonItemRepository comparisonItems;
    @Autowired private JourneyStateSyncService journeySync;
    @Autowired private JourneyPlanRepository plans;
    @Autowired private JourneyRegionRepository regions;
    @Autowired private JourneyHomeRepository homes;
    @Autowired private JourneyHomeTaskRepository tasks;
    @Autowired private EntityManager entityManager;
    @Autowired private ObjectMapper json;

    @Test
    void storesComparisonAndJourneyRows() {
        String id = "test-" + UUID.randomUUID().toString().substring(0, 12);
        Long userId = users.saveAndFlush(UserEntity.builder().loginId(id)
                .email(id + "@example.invalid").password("unused").nickname("Test").build()).getId();
        var comparisonsState = json.readTree("[{\"id\":\"pair-1\",\"comparedAt\":1700000000000,\"properties\":[{\"label\":\"Home A\",\"rent\":50},{\"label\":\"Home B\",\"rent\":60}]}]");
        comparisonSync.replace(userId, comparisonsState);
        var journeyState = json.readTree("{\"area\":{\"city\":\"Seoul\",\"name\":\"Test\"},\"dates\":{\"move\":\"2026-12-30\"},\"regions\":{\"Seoul Test\":{\"selectedId\":\"home-a\",\"homes\":[{\"id\":\"home-a\",\"title\":\"Home A\",\"rent\":50}],\"progress\":{\"home-a\":[\"Check contract\"]}}}}");
        journeySync.replace(userId, journeyState);
        entityManager.flush();
        entityManager.clear();

        var comparison = comparisons.findByUserIdAndClientComparisonId(userId, "pair-1").orElseThrow();
        assertEquals(2, comparisonItems.findAllByComparisonIdOrderByDisplayOrderAsc(comparison.getId()).size());
        assertEquals("Seoul", plans.findById(userId).orElseThrow().getAreaCity());
        var region = regions.findAllByUserId(userId).get(0);
        var home = homes.findAllByJourneyRegionIdOrderByDisplayOrderAsc(region.getId()).get(0);
        assertTrue(home.getSelected());
        assertEquals(1, tasks.findAllByJourneyHomeId(home.getId()).size());

        comparisonSync.replace(userId, comparisonsState);
        journeySync.replace(userId, journeyState);
        entityManager.flush();
        entityManager.clear();
        assertEquals(1, comparisons.findAllByUserIdOrderByCreatedAtDesc(userId).size());
        assertEquals(1, regions.findAllByUserId(userId).size());
    }
}
