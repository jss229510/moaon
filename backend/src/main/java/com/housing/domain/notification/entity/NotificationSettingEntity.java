/** 알림 설정 데이터를 DB 테이블에 매핑합니다. */
package com.housing.domain.notification.entity;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.PrePersist;
import jakarta.persistence.PreUpdate;
import jakarta.persistence.Table;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import lombok.AccessLevel;
import lombok.Getter;
import lombok.NoArgsConstructor;

@Entity @Table(name = "NOTIFICATION_SETTINGS") @Getter @NoArgsConstructor(access = AccessLevel.PROTECTED)
public class NotificationSettingEntity {
    @Id @GeneratedValue(strategy = GenerationType.IDENTITY) @Column(name = "NOTIFICATION_SETTING_ID") private Long id;
    @Column(name = "USER_ID", nullable = false, unique = true) private Long userId;
    @Column(name = "POLICY_NOTICE_ENABLED", nullable = false) private Boolean policyNoticeEnabled;
    @Column(name = "DOCUMENT_NOTICE_ENABLED", nullable = false) private Boolean documentNoticeEnabled;
    @Column(name = "RECOMMENDATION_NOTICE_ENABLED", nullable = false) private Boolean recommendationNoticeEnabled;
    @Column(name = "UPDATED_AT", nullable = false) private OffsetDateTime updatedAt;

    @Column(name = "RENT_NOTICE_ENABLED") private Boolean rentNoticeEnabled;
    @Column(name = "CHECKLIST_NOTICE_ENABLED") private Boolean checklistNoticeEnabled;
    @Column(name = "THRESHOLD_PERCENT") private Short thresholdPercent;
    @Column(name = "REGION_SCOPE", length = 20) private String regionScope;
    @Column(name = "EMAIL_ENABLED") private Boolean emailEnabled;
    @Column(name = "PUSH_ENABLED") private Boolean pushEnabled;
    @Column(name = "QUIET_HOURS", length = 30) private String quietHours;

    public NotificationSettingEntity(Long userId) { this.userId = userId; this.policyNoticeEnabled = true; this.documentNoticeEnabled = true; this.recommendationNoticeEnabled = true; }
    public void update(boolean policy, boolean document, boolean recommendation) { policyNoticeEnabled = policy; documentNoticeEnabled = document; recommendationNoticeEnabled = recommendation; }
    public void updatePageSettings(boolean rent, boolean policy, boolean checklist, boolean document,
                                   short threshold, String scope, boolean email, boolean push, String quietHours) {
        rentNoticeEnabled = rent;
        policyNoticeEnabled = policy;
        checklistNoticeEnabled = checklist;
        documentNoticeEnabled = document;
        thresholdPercent = threshold;
        regionScope = scope;
        emailEnabled = email;
        pushEnabled = push;
        this.quietHours = quietHours;
    }
    @PrePersist @PreUpdate void touch() { updatedAt = OffsetDateTime.now(ZoneOffset.UTC); }
}
