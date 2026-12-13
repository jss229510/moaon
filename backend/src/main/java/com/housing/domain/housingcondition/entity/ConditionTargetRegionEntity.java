/** 조건 대상 지역 데이터를 DB 테이블에 매핑합니다. */
package com.housing.domain.housingcondition.entity;

import jakarta.persistence.EmbeddedId;
import jakarta.persistence.Entity;
import jakarta.persistence.Table;
import lombok.AccessLevel;
import lombok.Getter;
import lombok.NoArgsConstructor;

@Entity
@Table(name = "CONDITION_TARGET_REGIONS")
@Getter
@NoArgsConstructor(access = AccessLevel.PROTECTED)
public class ConditionTargetRegionEntity {
    @EmbeddedId private ConditionTargetRegionId id;
    public ConditionTargetRegionEntity(Long conditionId, Long regionId) { id = new ConditionTargetRegionId(conditionId, regionId); }
}
