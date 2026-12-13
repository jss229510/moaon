/** 비교 상태를 동기화합니다. */
package com.housing.domain.comparison.service;

import com.housing.domain.comparison.entity.ComparisonHistoryEntity;
import com.housing.domain.comparison.entity.ComparisonItemEntity;
import com.housing.domain.comparison.repository.ComparisonHistoryRepository;
import com.housing.domain.comparison.repository.ComparisonItemRepository;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.HashSet;
import java.util.Set;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.JsonNode;

@Service @RequiredArgsConstructor
public class ComparisonStateSyncService {
    private final ComparisonHistoryRepository histories;
    private final ComparisonItemRepository items;

    public void replace(Long userId, JsonNode state) {
        if (!state.isArray()) throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
        Set<String> retained = new HashSet<>();
        for (JsonNode row : state) {
            String clientId = row.path("id").asString("");
            JsonNode properties = row.path("properties");
            if (clientId.isBlank() || clientId.length() > 500 || !retained.add(clientId)
                    || !properties.isArray() || properties.size() < 2 || properties.size() > Short.MAX_VALUE) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid comparison");
            }
            String title = properties.get(0).path("label").asString("Comparison");
            ComparisonHistoryEntity history = histories.findByUserIdAndClientComparisonId(userId, clientId)
                    .orElseGet(() -> new ComparisonHistoryEntity(userId, title.substring(0, Math.min(100, title.length()))));
            OffsetDateTime comparedAt = row.path("comparedAt").isNumber()
                    ? OffsetDateTime.ofInstant(Instant.ofEpochMilli(row.path("comparedAt").asLong()), ZoneOffset.UTC) : null;
            history.updateFromState(clientId, title.substring(0, Math.min(100, title.length())), comparedAt);
            Long comparisonId = histories.saveAndFlush(history).getId();
            items.deleteAllByComparisonId(comparisonId);
            items.flush();
            short order = 0;
            for (JsonNode property : properties) {
                String label = property.path("label").asString("");
                if (label.isBlank() || label.length() > 200) throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
                items.save(new ComparisonItemEntity(comparisonId, order++, label,
                        text(property, "title"), text(property, "location"), number(property, "rent"),
                        number(property, "maintenance"), number(property, "area"), number(property, "score")));
            }
        }
        histories.findAllByUserIdOrderByCreatedAtDesc(userId).stream()
                .filter(row -> row.getClientComparisonId() != null && !retained.contains(row.getClientComparisonId()))
                .forEach(histories::delete);
    }

    private static String text(JsonNode node, String key) {
        String value = node.path(key).asString("");
        return value.isBlank() ? null : value.substring(0, Math.min(200, value.length()));
    }

    private static BigDecimal number(JsonNode node, String key) {
        return node.path(key).isNumber() ? BigDecimal.valueOf(node.path(key).asDouble()) : null;
    }
}
