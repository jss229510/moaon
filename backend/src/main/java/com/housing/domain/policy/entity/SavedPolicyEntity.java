/** 저장된 정책 데이터를 DB 테이블에 매핑합니다. */
package com.housing.domain.policy.entity;

import jakarta.persistence.Column;
import jakarta.persistence.EmbeddedId;
import jakarta.persistence.Entity;
import jakarta.persistence.PrePersist;
import jakarta.persistence.Table;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import lombok.AccessLevel;
import lombok.Getter;
import lombok.NoArgsConstructor;

@Entity
@Table(name = "SAVED_POLICIES")
@Getter
@NoArgsConstructor(access = AccessLevel.PROTECTED)
public class SavedPolicyEntity {
    @EmbeddedId private SavedPolicyId id;
    @Column(name = "CREATED_AT", nullable = false) private OffsetDateTime createdAt;
    public SavedPolicyEntity(Long userId, Long policyId) { id = new SavedPolicyId(userId, policyId); }
    @PrePersist void onCreate() { createdAt = OffsetDateTime.now(ZoneOffset.UTC); }
}
