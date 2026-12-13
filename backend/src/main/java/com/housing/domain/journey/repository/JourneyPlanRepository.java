/** 이사 여정 계획 데이터를 조회하고 저장합니다. */
package com.housing.domain.journey.repository;

import com.housing.domain.journey.entity.JourneyPlanEntity;
import org.springframework.data.jpa.repository.JpaRepository;

public interface JourneyPlanRepository extends JpaRepository<JourneyPlanEntity, Long> { }
