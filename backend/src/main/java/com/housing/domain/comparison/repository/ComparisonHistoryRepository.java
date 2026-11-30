package com.housing.domain.comparison.repository;

import com.housing.domain.comparison.entity.ComparisonHistoryEntity;
import java.util.List;
import org.springframework.data.jpa.repository.JpaRepository;

public interface ComparisonHistoryRepository extends JpaRepository<ComparisonHistoryEntity, Long> {
    List<ComparisonHistoryEntity> findAllByUserIdOrderByCreatedAtDesc(Long userId);
}
