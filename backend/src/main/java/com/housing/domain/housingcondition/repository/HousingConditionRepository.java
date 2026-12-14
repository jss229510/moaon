/** 주거 조건 데이터를 조회하고 저장합니다. */
package com.housing.domain.housingcondition.repository;

import com.housing.domain.housingcondition.entity.HousingConditionEntity;
import java.util.List;
import java.util.Optional;
import org.springframework.data.jpa.repository.JpaRepository;

public interface HousingConditionRepository extends JpaRepository<HousingConditionEntity, Long> {

    List<HousingConditionEntity> findAllByUserIdAndActiveOrderByUpdatedAtDesc(Long userId, Boolean active);

    Optional<HousingConditionEntity> findFirstByUserIdAndActiveOrderByUpdatedAtDesc(Long userId, Boolean active);
}
