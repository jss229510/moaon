/** 지역 데이터를 DB 테이블에 매핑합니다. */
package com.housing.domain.region.entity;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import java.math.BigDecimal;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import lombok.AccessLevel;
import lombok.Builder;
import lombok.Getter;
import lombok.NoArgsConstructor;

@Entity
@Table(name = "REGIONS")
@Getter
@NoArgsConstructor(access = AccessLevel.PROTECTED)
public class RegionEntity {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    @Column(name = "REGION_ID")
    private Long id;

    @Column(name = "SIDO", nullable = false, length = 30)
    private String sido;

    @Column(name = "SIGUNGU", nullable = false, length = 50)
    private String sigungu;

    @Column(name = "DISPLAY_NAME", nullable = false, unique = true, length = 100)
    private String displayName;

    @Column(name = "LATITUDE", precision = 10, scale = 7)
    private BigDecimal latitude;

    @Column(name = "LONGITUDE", precision = 10, scale = 7)
    private BigDecimal longitude;

    @Column(name = "AVG_RENT")
    private Long averageRent;

    @Column(name = "AVG_MANAGEMENT_FEE")
    private Long averageManagementFee;

    @Column(name = "TRANSPORT_SCORE")
    private Short transportScore;

    @Column(name = "INFRA_SCORE")
    private Short infraScore;

    @Column(name = "SAFETY_SCORE")
    private Short safetyScore;

    @Column(name = "SUPPORT_SCORE")
    private Short supportScore;

    @Column(name = "CREATED_AT", nullable = false)
    private OffsetDateTime createdAt;

    @Column(name = "UPDATED_AT", nullable = false)
    private OffsetDateTime updatedAt;

    @Builder
    private RegionEntity(String sido, String sigungu, String displayName, BigDecimal latitude, BigDecimal longitude,
                         Long averageRent, Long averageManagementFee, Short transportScore, Short infraScore,
                         Short safetyScore, Short supportScore) {
        this.sido = sido;
        this.sigungu = sigungu;
        this.displayName = displayName;
        this.latitude = latitude;
        this.longitude = longitude;
        this.averageRent = averageRent;
        this.averageManagementFee = averageManagementFee;
        this.transportScore = transportScore;
        this.infraScore = infraScore;
        this.safetyScore = safetyScore;
        this.supportScore = supportScore;
    }

    @jakarta.persistence.PrePersist
    void onCreate() {
        OffsetDateTime now = OffsetDateTime.now(ZoneOffset.UTC);
        createdAt = now;
        updatedAt = now;
    }

    @jakarta.persistence.PreUpdate
    void onUpdate() {
        updatedAt = OffsetDateTime.now(ZoneOffset.UTC);
    }
}
