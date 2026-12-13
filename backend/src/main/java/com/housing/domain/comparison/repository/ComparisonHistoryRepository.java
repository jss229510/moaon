/** 비교 기록 데이터를 조회하고 저장합니다. */
package com.housing.domain.comparison.repository;

import com.housing.domain.comparison.entity.ComparisonHistoryEntity;
import java.util.List;
import java.util.Optional;
import org.springframework.data.jpa.repository.JpaRepository;

public interface ComparisonHistoryRepository extends JpaRepository<ComparisonHistoryEntity, Long> {
    List<ComparisonHistoryEntity> findAllByUserIdOrderByCreatedAtDesc(Long userId);
    Optional<ComparisonHistoryEntity> findByUserIdAndClientComparisonId(Long userId, String clientComparisonId);
}
