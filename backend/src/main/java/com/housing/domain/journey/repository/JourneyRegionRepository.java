package com.housing.domain.journey.repository;

import com.housing.domain.journey.entity.JourneyRegionEntity;
import java.util.List;
import org.springframework.data.jpa.repository.JpaRepository;

public interface JourneyRegionRepository extends JpaRepository<JourneyRegionEntity, Long> {
    List<JourneyRegionEntity> findAllByUserId(Long userId);
}
