package com.housing.domain.housingcondition.repository;

import com.housing.domain.housingcondition.entity.ConditionRoomTypeEntity;
import com.housing.domain.housingcondition.entity.ConditionRoomTypeId;
import java.util.List;
import org.springframework.data.jpa.repository.JpaRepository;

public interface ConditionRoomTypeRepository extends JpaRepository<ConditionRoomTypeEntity, ConditionRoomTypeId> {
    List<ConditionRoomTypeEntity> findAllByIdConditionId(Long conditionId);
}
