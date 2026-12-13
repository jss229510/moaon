/** 도메인 상태 동기화 통합 동작을 검증합니다. */
package com.housing.global.storage;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.housing.domain.housingcondition.repository.HousingConditionRepository;
import com.housing.domain.housingcondition.repository.ConditionTargetRegionRepository;
import com.housing.domain.housingcondition.service.HousingConditionStateSyncService;
import com.housing.domain.movechecklist.repository.MoveChecklistItemRepository;
import com.housing.domain.movechecklist.service.MoveChecklistStateSyncService;
import com.housing.domain.notification.repository.NotificationSettingRepository;
import com.housing.domain.notification.service.NotificationStateSyncService;
import com.housing.domain.user.entity.UserEntity;
import com.housing.domain.user.repository.UserRepository;
import com.housing.domain.region.entity.RegionEntity;
import com.housing.domain.region.repository.RegionRepository;
import com.housing.domain.favorite.repository.FavoriteRepository;
import jakarta.persistence.EntityManager;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.ObjectMapper;

@SpringBootTest
@Transactional
class DomainStateSyncIntegrationTest {
    @Autowired private UserRepository users;
    @Autowired private HousingConditionStateSyncService conditions;
    @Autowired private HousingConditionRepository conditionRows;
    @Autowired private ConditionTargetRegionRepository targetRegions;
    @Autowired private MoveChecklistStateSyncService checklist;
    @Autowired private MoveChecklistItemRepository checklistRows;
    @Autowired private NotificationStateSyncService notifications;
    @Autowired private NotificationSettingRepository notificationRows;
    @Autowired private ObjectMapper json;
    @Autowired private EntityManager entityManager;
    @Autowired private RegionRepository regions;
    @Autowired private FavoriteRepository favorites;
    @Autowired private CatalogStateSyncService catalogs;

    @Test
    void savesFavoritesOnlyForKnownRegions() {
        Long userId = createUser();
        regions.saveAndFlush(RegionEntity.builder().sido("Seoul").sigungu("Test")
                .displayName("Seoul Test").build());
        var selected = json.createArrayNode().add("Seoul Test");
        catalogs.syncFavorites(userId, selected);
        entityManager.flush();
        entityManager.clear();
        assertEquals(1, favorites.findAllByUserIdOrderByCreatedAtDesc(userId).size());

        selected.add("Unknown Region");
        catalogs.syncFavorites(userId, selected);
        entityManager.flush();
        entityManager.clear();
        assertEquals(1, favorites.findAllByUserIdOrderByCreatedAtDesc(userId).size());
    }

    @Test
    void storesMonthlyAndJeonseConditions() {
        Long userId = createUser();
        regions.saveAndFlush(RegionEntity.builder().sido("Seoul").sigungu("Test")
                .displayName("Seoul Test").build());
        var state = json.createObjectNode();
        state.put("dealType", "\uC6D4\uC138");
        state.put("depositBudget", 1000);
        state.put("rentBudget", 50);
        state.putArray("roomTypes").add("\uC6D0\uB8F8");
        state.putArray("targetRegions").addObject().put("sido", "Seoul").put("sigungu", "Test");
        state.putObject("birthDate").put("y", "2000").put("m", "1").put("d", "2");
        conditions.saveComplete(userId, state);
        entityManager.flush();
        entityManager.clear();
        var monthly = conditionRows.findFirstByUserIdAndActiveOrderByUpdatedAtDesc(userId, true).orElseThrow();
        assertEquals("MONTHLY", monthly.getDealType());
        assertEquals(50L, monthly.getMonthlyRentBudget());
        assertEquals(1, targetRegions.findAllByIdConditionId(monthly.getId()).size());

        state.put("dealType", "\uC804\uC138");
        state.putNull("rentBudget");
        conditions.saveComplete(userId, state);
        entityManager.flush();
        entityManager.clear();
        var jeonse = conditionRows.findFirstByUserIdAndActiveOrderByUpdatedAtDesc(userId, true).orElseThrow();
        assertEquals(monthly.getId(), jeonse.getId());
        assertEquals("JEONSE", jeonse.getDealType());
        assertNull(jeonse.getMonthlyRentBudget());
    }

    @Test
    void replacesChecklistByClientId() {
        Long userId = createUser();
        var state = json.createArrayNode();
        state.addObject().put("id", "custom-1").put("title", "First").put("stage", "Before")
                .put("due", 2).put("done", false);
        checklist.replace(userId, state);
        entityManager.flush();
        entityManager.clear();
        assertEquals(1, checklistRows.findAllByUserIdOrderByDisplayOrderAsc(userId).size());

        state.remove(0);
        state.addObject().put("id", "custom-1").put("title", "First").put("stage", "Before")
                .put("due", 2).put("done", true);
        checklist.replace(userId, state);
        entityManager.flush();
        entityManager.clear();
        var saved = checklistRows.findAllByUserIdOrderByDisplayOrderAsc(userId);
        assertEquals(1, saved.size());
        assertTrue(saved.get(0).getCompleted());
    }

    @Test
    void storesNotificationPreferences() {
        Long userId = createUser();
        var state = json.createObjectNode();
        state.putObject("types").put("rent", false).put("policy", true)
                .put("checklist", true).put("document", false);
        state.put("threshold", 4).put("regionScope", "all").put("quietHours", "off");
        state.putObject("channels").put("email", true).put("push", false);
        notifications.save(userId, state);
        entityManager.flush();
        entityManager.clear();
        var saved = notificationRows.findByUserId(userId).orElseThrow();
        assertFalse(saved.getRentNoticeEnabled());
        assertTrue(saved.getChecklistNoticeEnabled());
        assertEquals((short) 4, saved.getThresholdPercent());
        assertTrue(saved.getEmailEnabled());
    }

    private Long createUser() {
        String id = "test-" + UUID.randomUUID().toString().substring(0, 12);
        return users.saveAndFlush(UserEntity.builder().loginId(id).email(id + "@example.invalid")
                .password("unused").nickname("Test").build()).getId();
    }
}
