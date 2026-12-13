/** 조건 대상 지역 데이터를 조회하고 저장합니다. */
package com.housing.domain.housingcondition.repository;

import com.housing.domain.housingcondition.entity.ConditionTargetRegionEntity;
import com.housing.domain.housingcondition.entity.ConditionTargetRegionId;
import java.util.List;
import org.springframework.data.jpa.repository.JpaRepository;

public interface ConditionTargetRegionRepository extends JpaRepository<ConditionTargetRegionEntity, ConditionTargetRegionId> {
    List<ConditionTargetRegionEntity> findAllByIdConditionId(Long conditionId);
}
