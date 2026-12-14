/** 비교 지역 데이터를 조회하고 저장합니다. */
package com.housing.domain.comparison.repository;

import com.housing.domain.comparison.entity.ComparisonRegionEntity;
import java.util.List;
import org.springframework.data.jpa.repository.JpaRepository;

public interface ComparisonRegionRepository extends JpaRepository<ComparisonRegionEntity, Long> {
    List<ComparisonRegionEntity> findAllByComparisonIdOrderByDisplayOrderAsc(Long comparisonId);
}
