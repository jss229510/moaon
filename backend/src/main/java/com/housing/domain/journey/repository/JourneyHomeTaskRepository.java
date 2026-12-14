/** 이사 여정 집 할 일 데이터를 조회하고 저장합니다. */
package com.housing.domain.journey.repository;

import com.housing.domain.journey.entity.JourneyHomeTaskEntity;
import java.util.List;
import org.springframework.data.jpa.repository.JpaRepository;

public interface JourneyHomeTaskRepository extends JpaRepository<JourneyHomeTaskEntity, Long> {
    List<JourneyHomeTaskEntity> findAllByJourneyHomeId(Long journeyHomeId);
}
