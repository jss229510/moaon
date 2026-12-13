/** 추천 데이터를 DB 테이블에 매핑합니다. */
package com.housing.domain.recommendation.entity;

import jakarta.persistence.*;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import lombok.AccessLevel;
import lombok.Getter;
import lombok.NoArgsConstructor;

@Entity @Table(name = "RECOMMENDATIONS") @Getter @NoArgsConstructor(access = AccessLevel.PROTECTED)
public class RecommendationEntity {
    @Id @GeneratedValue(strategy = GenerationType.IDENTITY) @Column(name = "RECOMMENDATION_ID") private Long id;
    @Column(name = "USER_ID", nullable = false) private Long userId;
    @Column(name = "CONDITION_ID", nullable = false) private Long conditionId;
    @Column(name = "STATUS", nullable = false, length = 20) private String status;
    @Column(name = "CREATED_AT", nullable = false) private OffsetDateTime createdAt;
    public RecommendationEntity(Long userId, Long conditionId) { this.userId = userId; this.conditionId = conditionId; this.status = "COMPLETED"; }
    @PrePersist void onCreate() { createdAt = OffsetDateTime.now(ZoneOffset.UTC); }
}
