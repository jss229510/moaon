/** 비교 지역 데이터를 DB 테이블에 매핑합니다. */
package com.housing.domain.comparison.entity;

import jakarta.persistence.*;
import lombok.AccessLevel;
import lombok.Getter;
import lombok.NoArgsConstructor;

@Entity @Table(name = "COMPARISON_REGIONS") @Getter @NoArgsConstructor(access = AccessLevel.PROTECTED)
public class ComparisonRegionEntity {
    @Id @GeneratedValue(strategy = GenerationType.IDENTITY) @Column(name = "COMPARISON_REGION_ID") private Long id;
    @Column(name = "COMPARISON_ID", nullable = false) private Long comparisonId;
    @Column(name = "REGION_ID", nullable = false) private Long regionId;
    @Column(name = "DISPLAY_ORDER", nullable = false) private Short displayOrder;
}
