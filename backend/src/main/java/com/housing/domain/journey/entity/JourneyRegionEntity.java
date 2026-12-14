/** 이사 여정 지역 데이터를 DB 테이블에 매핑합니다. */
package com.housing.domain.journey.entity;

import jakarta.persistence.*;
import lombok.AccessLevel;
import lombok.Getter;
import lombok.NoArgsConstructor;

@Entity @Table(name = "JOURNEY_REGIONS") @Getter @NoArgsConstructor(access = AccessLevel.PROTECTED)
public class JourneyRegionEntity {
    @Id @GeneratedValue(strategy = GenerationType.IDENTITY) @Column(name = "JOURNEY_REGION_ID") private Long id;
    @Column(name = "USER_ID", nullable = false) private Long userId;
    @Column(name = "REGION_KEY", nullable = false, length = 150) private String regionKey;
    public JourneyRegionEntity(Long userId, String regionKey) { this.userId = userId; this.regionKey = regionKey; }
}
