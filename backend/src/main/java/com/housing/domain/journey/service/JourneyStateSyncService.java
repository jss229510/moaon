/** 이사 여정 상태를 동기화합니다. */
package com.housing.domain.journey.service;

import com.housing.domain.journey.entity.JourneyHomeEntity;
import com.housing.domain.journey.entity.JourneyHomeTaskEntity;
import com.housing.domain.journey.entity.JourneyPlanEntity;
import com.housing.domain.journey.entity.JourneyRegionEntity;
import com.housing.domain.journey.repository.JourneyHomeRepository;
import com.housing.domain.journey.repository.JourneyHomeTaskRepository;
import com.housing.domain.journey.repository.JourneyPlanRepository;
import com.housing.domain.journey.repository.JourneyRegionRepository;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.format.DateTimeParseException;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.JsonNode;

@Service @RequiredArgsConstructor
public class JourneyStateSyncService {
    private final JourneyPlanRepository plans;
    private final JourneyRegionRepository regions;
    private final JourneyHomeRepository homes;
    private final JourneyHomeTaskRepository tasks;

    public void replace(Long userId, JsonNode state) {
        JsonNode groups = state.path("regions");
        if (!groups.isObject()) return;
        JsonNode area = state.path("area");
        JsonNode dates = state.path("dates");
        JourneyPlanEntity plan = plans.findById(userId).orElseGet(() -> new JourneyPlanEntity(userId));
        plan.update(text(area, "city", 50), text(area, "name", 100), area.isObject() ? area.toString() : null,
                date(dates.path("contract")), date(dates.path("balance")), date(dates.path("move")));
        plans.saveAndFlush(plan);
        regions.deleteAll(regions.findAllByUserId(userId));
        regions.flush();

        var names = groups.properties();
        for (var entry : names) {
            String regionKey = entry.getKey();
            if (regionKey.isBlank() || regionKey.length() > 150) throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
            JsonNode group = entry.getValue();
            JourneyRegionEntity region = regions.save(new JourneyRegionEntity(userId, regionKey));
            JsonNode selected = group.path("selectedId");
            JsonNode homeList = group.path("homes");
            if (!homeList.isArray() || homeList.size() > Short.MAX_VALUE) continue;
            short order = 0;
            for (JsonNode item : homeList) {
                String clientId = item.path("id").asString("");
                String title = item.path("title").asString("");
                if (clientId.isBlank() || clientId.length() > 100 || title.isBlank() || title.length() > 200)
                    throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid journey home");
                JourneyHomeEntity home = new JourneyHomeEntity(region.getId(), clientId, title, order++,
                        clientId.equals(selected.asString("")));
                home.setDetails(text(item, "url", 500), text(item, "source", Integer.MAX_VALUE),
                        text(item, "address", 255), number(item, "deposit"), number(item, "rent"),
                        number(item, "maintenance"), number(item, "brokerFee"), number(item, "movingCost"),
                        text(item, "stationName", 100), item.path("stationMinutes").isNumber()
                                ? item.path("stationMinutes").asInt() : null,
                        number(item, "area"), text(item, "available", 50),
                        text(item, "question", Integer.MAX_VALUE), text(item, "contract", 100));
                home = homes.save(home);
                JsonNode progress = group.path("progress").path(clientId);
                if (progress.isArray()) {
                    for (JsonNode task : progress) {
                        String label = task.asString("");
                        if (!label.isBlank() && label.length() <= 300) {
                            tasks.save(new JourneyHomeTaskEntity(home.getId(), label));
                        }
                    }
                }
            }
        }
    }

    private static String text(JsonNode node, String key, int max) {
        String value = node.path(key).asString("").strip();
        return value.isEmpty() || value.length() > max ? null : value;
    }

    private static BigDecimal number(JsonNode node, String key) {
        return node.path(key).isNumber() ? BigDecimal.valueOf(node.path(key).asDouble()) : null;
    }

    private static LocalDate date(JsonNode node) {
        try { return LocalDate.parse(node.asString()); }
        catch (DateTimeParseException exception) { return null; }
    }
}
