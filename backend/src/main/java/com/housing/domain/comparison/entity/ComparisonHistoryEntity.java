package com.housing.domain.comparison.entity;

import jakarta.persistence.*;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import lombok.AccessLevel;
import lombok.Getter;
import lombok.NoArgsConstructor;

@Entity @Table(name = "COMPARISON_HISTORIES") @Getter @NoArgsConstructor(access = AccessLevel.PROTECTED)
public class ComparisonHistoryEntity {
    @Id @GeneratedValue(strategy = GenerationType.IDENTITY) @Column(name = "COMPARISON_ID") private Long id;
    @Column(name = "USER_ID", nullable = false) private Long userId;
    @Column(name = "TITLE", nullable = false, length = 100) private String title;
    @Column(name = "CREATED_AT", nullable = false) private OffsetDateTime createdAt;
    public ComparisonHistoryEntity(Long userId, String title) { this.userId = userId; this.title = title; }
    @PrePersist void onCreate() { createdAt = OffsetDateTime.now(ZoneOffset.UTC); }
}
