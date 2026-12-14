/** 문의 데이터를 DB 테이블에 매핑합니다. */
package com.housing.domain.inquiry.entity;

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

@Entity @Table(name = "INQUIRIES") @Getter @NoArgsConstructor(access = AccessLevel.PROTECTED)
public class InquiryEntity {
    @Id @GeneratedValue(strategy = GenerationType.IDENTITY) @Column(name = "INQUIRY_ID") private Long id;
    @Column(name = "USER_ID") private Long userId;
    @Column(name = "INQUIRY_TYPE", nullable = false, length = 30) private String inquiryType;
    @Column(name = "CONTENT", nullable = false) private String content;
    @Column(name = "STATUS", nullable = false, length = 20) private String status;
    @Column(name = "ANSWER") private String answer;
    @Column(name = "ANSWERED_AT") private OffsetDateTime answeredAt;
    @Column(name = "CREATED_AT", nullable = false) private OffsetDateTime createdAt;
    @Column(name = "UPDATED_AT", nullable = false) private OffsetDateTime updatedAt;
    @Column(name = "CLIENT_INQUIRY_ID", length = 100) private String clientInquiryId;
    public InquiryEntity(Long userId, String inquiryType, String content) { this(userId, inquiryType, content, null); }
    public InquiryEntity(Long userId, String inquiryType, String content, String clientInquiryId) {
        this.userId = userId;
        this.inquiryType = inquiryType;
        this.content = content;
        this.clientInquiryId = clientInquiryId;
        this.status = "RECEIVED";
    }
    @PrePersist void onCreate() { OffsetDateTime now = OffsetDateTime.now(ZoneOffset.UTC); createdAt = now; updatedAt = now; }
    @PreUpdate void onUpdate() { updatedAt = OffsetDateTime.now(ZoneOffset.UTC); }
}
