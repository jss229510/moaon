package com.housing.domain.journey.repository;

import com.housing.domain.journey.entity.JourneyPlanEntity;
import org.springframework.data.jpa.repository.JpaRepository;

public interface JourneyPlanRepository extends JpaRepository<JourneyPlanEntity, Long> { }
