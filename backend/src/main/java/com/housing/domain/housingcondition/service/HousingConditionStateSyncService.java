/** 주거 조건 상태를 동기화합니다. */
package com.housing.domain.housingcondition.service;

import com.housing.domain.housingcondition.entity.ConditionRoomTypeEntity;
import com.housing.domain.housingcondition.entity.ConditionTargetRegionEntity;
import com.housing.domain.housingcondition.entity.ConditionTargetRegionId;
import com.housing.domain.housingcondition.entity.HousingConditionEntity;
import com.housing.domain.housingcondition.repository.ConditionRoomTypeRepository;
import com.housing.domain.housingcondition.repository.ConditionTargetRegionRepository;
import com.housing.domain.housingcondition.repository.HousingConditionRepository;
import com.housing.domain.region.repository.RegionRepository;
import java.time.DateTimeException;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.util.HashSet;
import java.util.Set;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import tools.jackson.databind.JsonNode;

@Service
@RequiredArgsConstructor
public class HousingConditionStateSyncService {
    private final HousingConditionRepository conditions;
    private final ConditionRoomTypeRepository roomTypes;
    private final ConditionTargetRegionRepository targetRegions;
    private final RegionRepository regions;

    public void saveComplete(Long userId, JsonNode state) {
        String dealType = switch (state.path("dealType").asString("")) {
            case "\uC6D4\uC138" -> "MONTHLY";
            case "\uC804\uC138" -> "JEONSE";
            default -> null;
        };
        Long deposit = longValue(state.path("depositBudget"));
        Long rent = longValue(state.path("rentBudget"));
        if (dealType == null || deposit == null || ("MONTHLY".equals(dealType) && rent == null)
                || !state.path("roomTypes").isArray() || state.path("roomTypes").isEmpty()) return;
        if ("JEONSE".equals(dealType)) rent = null;
        Long monthlyRent = rent;

        HousingConditionEntity condition = conditions.findFirstByUserIdAndActiveOrderByUpdatedAtDesc(userId, true)
                .orElseGet(() -> HousingConditionEntity.builder().userId(userId)
                        .depositBudget(deposit).monthlyRentBudget(monthlyRent).dealType(dealType).build());
        condition.updateFromOnboarding(regionName(state.path("targetRegions").path(0)),
                regionName(state.path("workRegion")), deposit, rent,
                state.path("maxCommute").isNumber() ? state.path("maxCommute").asInt() : null,
                null, dealType, birthDate(state.path("birthDate")),
                text(state.path("region").path("sido"), 30), text(state.path("region").path("sigungu"), 50),
                longValue(state.path("income").path("amount")), text(state.path("income").path("basis"), 20),
                longValue(state.path("monthlyExpense").path("total")),
                text(state.path("livesApart"), 20), text(state.path("homeless"), 20),
                timestamp(state.path("optionalConsentAt")));
        condition = conditions.saveAndFlush(condition);

        Set<String> selected = new HashSet<>();
        state.path("roomTypes").forEach(room -> {
            String name = text(room, 30);
            if (name != null) selected.add(name);
        });
        Long conditionId = condition.getId();
        roomTypes.findAllByIdConditionId(conditionId).stream()
                .filter(room -> !selected.contains(room.getId().getRoomType())).forEach(roomTypes::delete);
        selected.stream().filter(name -> roomTypes.findById(
                new com.housing.domain.housingcondition.entity.ConditionRoomTypeId(conditionId, name)).isEmpty())
                .map(name -> new ConditionRoomTypeEntity(conditionId, name)).forEach(roomTypes::save);

        JsonNode requestedRegions = state.path("targetRegions");
        if (!requestedRegions.isArray()) return;
        Set<Long> regionIds = new HashSet<>();
        for (JsonNode requested : requestedRegions) {
            String sido = text(requested.path("sido"), 30);
            String sigungu = text(requested.path("sigungu"), 50);
            if (sido == null || sigungu == null) return;
            var matches = regions.findAllBySidoAndSigungu(sido, sigungu);
            if (matches.size() != 1) return;
            regionIds.add(matches.get(0).getId());
        }
        targetRegions.findAllByIdConditionId(conditionId).stream()
                .filter(row -> !regionIds.contains(row.getId().getRegionId())).forEach(targetRegions::delete);
        for (Long regionId : regionIds) {
            ConditionTargetRegionId id = new ConditionTargetRegionId(conditionId, regionId);
            if (!targetRegions.existsById(id)) targetRegions.save(new ConditionTargetRegionEntity(conditionId, regionId));
        }
    }

    private static Long longValue(JsonNode node) {
        return node.isIntegralNumber() && node.asLong() >= 0 ? node.asLong() : null;
    }

    private static String text(JsonNode node, int maxLength) {
        String value = node.asString("").strip();
        return value.isEmpty() || value.length() > maxLength ? null : value;
    }

    private static String regionName(JsonNode node) {
        String sido = text(node.path("sido"), 30);
        String sigungu = text(node.path("sigungu"), 50);
        if (sido == null) return null;
        String name = sigungu == null ? sido : sido + " " + sigungu;
        return name.length() <= 100 ? name : null;
    }

    private static LocalDate birthDate(JsonNode node) {
        try {
            return LocalDate.of(Integer.parseInt(node.path("y").asString()),
                    Integer.parseInt(node.path("m").asString()), Integer.parseInt(node.path("d").asString()));
        } catch (DateTimeException | NumberFormatException exception) {
            return null;
        }
    }

    private static OffsetDateTime timestamp(JsonNode node) {
        try { return OffsetDateTime.parse(node.asString()); }
        catch (DateTimeException exception) { return null; }
    }
}
