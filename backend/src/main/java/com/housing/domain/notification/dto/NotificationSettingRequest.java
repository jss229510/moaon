/** 알림 설정 요청 데이터를 전달합니다. */
package com.housing.domain.notification.dto;
public record NotificationSettingRequest(boolean policyNoticeEnabled, boolean documentNoticeEnabled, boolean recommendationNoticeEnabled) { }
