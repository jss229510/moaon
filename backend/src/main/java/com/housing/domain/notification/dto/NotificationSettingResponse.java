package com.housing.domain.notification.dto;
import com.housing.domain.notification.entity.NotificationSettingEntity;
public record NotificationSettingResponse(boolean policyNoticeEnabled, boolean documentNoticeEnabled, boolean recommendationNoticeEnabled) {
    public static NotificationSettingResponse from(NotificationSettingEntity setting) { return new NotificationSettingResponse(setting.getPolicyNoticeEnabled(), setting.getDocumentNoticeEnabled(), setting.getRecommendationNoticeEnabled()); }
}
