/** 이사 여정 계획 데이터를 DB 테이블에 매핑합니다. */
package com.housing.domain.journey.entity;

import jakarta.persistence.*;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import lombok.AccessLevel;
import lombok.Getter;
import lombok.NoArgsConstructor;
import org.hibernate.annotations.ColumnTransformer;

@Entity @Table(name = "JOURNEY_PLANS") @Getter @NoArgsConstructor(access = AccessLevel.PROTECTED)
public class JourneyPlanEntity {
    @Id @Column(name = "USER_ID") private Long userId;
    @Column(name = "AREA_CITY", length = 50) private String areaCity;
    @Column(name = "AREA_NAME", length = 100) private String areaName;
    @Column(name = "AREA_DETAILS", columnDefinition = "jsonb")
    @ColumnTransformer(read = "area_details::text", write = "?::jsonb") private String areaDetails;
    @Column(name = "CONTRACT_DATE") private LocalDate contractDate;
    @Column(name = "BALANCE_DATE") private LocalDate balanceDate;
    @Column(name = "MOVE_DATE") private LocalDate moveDate;
    @Column(name = "CREATED_AT", nullable = false) private OffsetDateTime createdAt;
    @Column(name = "UPDATED_AT", nullable = false) private OffsetDateTime updatedAt;

    public JourneyPlanEntity(Long userId) { this.userId = userId; }
    public void update(String areaCity, String areaName, String areaDetails,
                       LocalDate contractDate, LocalDate balanceDate, LocalDate moveDate) {
        this.areaCity = areaCity;
        this.areaName = areaName;
        this.areaDetails = areaDetails;
        this.contractDate = contractDate;
        this.balanceDate = balanceDate;
        this.moveDate = moveDate;
    }
    @PrePersist void create() { createdAt = OffsetDateTime.now(ZoneOffset.UTC); updatedAt = createdAt; }
    @PreUpdate void touch() { updatedAt = OffsetDateTime.now(ZoneOffset.UTC); }
}
