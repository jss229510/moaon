package com.housing.domain.journey.repository;

import com.housing.domain.journey.entity.JourneyHomeEntity;
import java.util.List;
import org.springframework.data.jpa.repository.JpaRepository;

public interface JourneyHomeRepository extends JpaRepository<JourneyHomeEntity, Long> {
    List<JourneyHomeEntity> findAllByJourneyRegionIdOrderByDisplayOrderAsc(Long journeyRegionId);
}
