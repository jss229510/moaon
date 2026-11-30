package com.housing.domain.recommendation.repository;

import com.housing.domain.recommendation.entity.RecommendationRegionEntity;
import java.util.List;
import org.springframework.data.jpa.repository.JpaRepository;

public interface RecommendationRegionRepository extends JpaRepository<RecommendationRegionEntity, Long> {
    List<RecommendationRegionEntity> findAllByRecommendationIdOrderByRankingAsc(Long recommendationId);
}
