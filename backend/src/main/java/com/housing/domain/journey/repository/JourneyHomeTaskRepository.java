package com.housing.domain.journey.repository;

import com.housing.domain.journey.entity.JourneyHomeTaskEntity;
import java.util.List;
import org.springframework.data.jpa.repository.JpaRepository;

public interface JourneyHomeTaskRepository extends JpaRepository<JourneyHomeTaskEntity, Long> {
    List<JourneyHomeTaskEntity> findAllByJourneyHomeId(Long journeyHomeId);
}
