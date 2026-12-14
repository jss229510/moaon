/** 이사 여정 지역 데이터를 조회하고 저장합니다. */
package com.housing.domain.journey.repository;

import com.housing.domain.journey.entity.JourneyRegionEntity;
import java.util.List;
import org.springframework.data.jpa.repository.JpaRepository;

public interface JourneyRegionRepository extends JpaRepository<JourneyRegionEntity, Long> {
    List<JourneyRegionEntity> findAllByUserId(Long userId);
}
