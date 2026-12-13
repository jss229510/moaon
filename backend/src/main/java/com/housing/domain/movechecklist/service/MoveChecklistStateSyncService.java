/** 이사 체크리스트 상태를 동기화합니다. */
package com.housing.domain.movechecklist.service;

import com.housing.domain.movechecklist.entity.MoveChecklistItemEntity;
import com.housing.domain.movechecklist.repository.MoveChecklistItemRepository;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.JsonNode;

@Service
@RequiredArgsConstructor
public class MoveChecklistStateSyncService {
    private final MoveChecklistItemRepository items;

    public void replace(Long userId, JsonNode state) {
        if (!state.isArray()) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "moveChecklist must be an array");
        List<MoveChecklistItemEntity> existing = items.findAllByUserIdOrderByDisplayOrderAsc(userId);
        Map<String, MoveChecklistItemEntity> byClientId = new HashMap<>();
        existing.forEach(item -> byClientId.putIfAbsent(item.getClientItemId(), item));
        Set<String> retained = new HashSet<>();
        List<MoveChecklistItemEntity> updated = new ArrayList<>();
        int order = 0;
        for (JsonNode row : state) {
            String id = row.path("id").asString("");
            String title = row.path("title").asString("");
            String category = row.path("stage").asString("");
            String link = row.path("link").asString("");
            JsonNode due = row.path("due");
            if (id.isBlank() || id.length() > 100 || title.isBlank() || title.length() > 150
                    || category.length() > 30 || link.length() > 100 || !retained.add(id)
                    || (due.isNumber() && (due.asInt() < Short.MIN_VALUE || due.asInt() > Short.MAX_VALUE))) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid move checklist item");
            }
            MoveChecklistItemEntity item = byClientId.getOrDefault(id, new MoveChecklistItemEntity(userId, id));
            item.updateFromState(title, row.path("description").asString(null), category,
                    due.isNumber() ? (short) due.asInt() : null, row.path("done").asBoolean(false),
                    order++, row.path("memo").asString(null), link.isBlank() ? null : link,
                    row.path("region").asBoolean(false));
            updated.add(item);
        }
        items.saveAll(updated);
        existing.stream().filter(item -> !retained.contains(item.getClientItemId())).forEach(items::delete);
    }
}
