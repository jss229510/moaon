/** 알림 상태를 동기화합니다. */
package com.housing.domain.notification.service;

import com.housing.domain.notification.entity.NotificationSettingEntity;
import com.housing.domain.notification.repository.NotificationSettingRepository;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import tools.jackson.databind.JsonNode;

@Service
@RequiredArgsConstructor
public class NotificationStateSyncService {
    private final NotificationSettingRepository settings;

    public void save(Long userId, JsonNode value) {
        JsonNode types = value.path("types");
        if (!types.isObject()) return;
        int threshold = value.path("threshold").asInt(0);
        String scope = value.path("regionScope").asString("");
        String quietHours = value.path("quietHours").asString("");
        if (threshold < 1 || threshold > 10 || scope.length() > 20 || quietHours.length() > 30) return;
        JsonNode channels = value.path("channels");
        NotificationSettingEntity setting = settings.findByUserId(userId)
                .orElseGet(() -> new NotificationSettingEntity(userId));
        setting.updatePageSettings(types.path("rent").asBoolean(true),
                types.path("policy").asBoolean(setting.getPolicyNoticeEnabled()),
                types.path("checklist").asBoolean(false),
                types.path("document").asBoolean(setting.getDocumentNoticeEnabled()),
                (short) threshold, scope, channels.path("email").asBoolean(false),
                channels.path("push").asBoolean(false), quietHours);
        settings.save(setting);
    }
}
