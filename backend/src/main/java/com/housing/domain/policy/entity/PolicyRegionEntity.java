/** 정책 지역 데이터를 DB 테이블에 매핑합니다. */
package com.housing.domain.policy.entity;

import jakarta.persistence.*;
import lombok.AccessLevel;
import lombok.Getter;
import lombok.NoArgsConstructor;

@Entity @Table(name = "POLICY_REGIONS") @Getter @NoArgsConstructor(access = AccessLevel.PROTECTED)
public class PolicyRegionEntity {
    @Id @GeneratedValue(strategy = GenerationType.IDENTITY) @Column(name = "POLICY_REGION_ID") private Long id;
    @Column(name = "POLICY_ID", nullable = false) private Long policyId;
    @Column(name = "REGION_ID", nullable = false) private Long regionId;
}
