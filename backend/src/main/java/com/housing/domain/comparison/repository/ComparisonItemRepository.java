/** 비교 항목 데이터를 조회하고 저장합니다. */
package com.housing.domain.comparison.repository;

import com.housing.domain.comparison.entity.ComparisonItemEntity;
import java.util.List;
import org.springframework.data.jpa.repository.JpaRepository;

public interface ComparisonItemRepository extends JpaRepository<ComparisonItemEntity, Long> {
    List<ComparisonItemEntity> findAllByComparisonIdOrderByDisplayOrderAsc(Long comparisonId);
    void deleteAllByComparisonId(Long comparisonId);
}
