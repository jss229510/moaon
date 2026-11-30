package com.housing.domain.recommendation.repository;

import com.housing.domain.recommendation.entity.RecommendationEntity;
import java.util.List;
import org.springframework.data.jpa.repository.JpaRepository;

public interface RecommendationRepository extends JpaRepository<RecommendationEntity, Long> {
    List<RecommendationEntity> findAllByUserIdOrderByCreatedAtDesc(Long userId);
}
