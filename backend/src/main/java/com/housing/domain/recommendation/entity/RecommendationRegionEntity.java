/** 추천 지역 데이터를 DB 테이블에 매핑합니다. */
package com.housing.domain.recommendation.entity;

import jakarta.persistence.*;
import lombok.AccessLevel;
import lombok.Getter;
import lombok.NoArgsConstructor;

@Entity @Table(name = "RECOMMENDATION_REGIONS") @Getter @NoArgsConstructor(access = AccessLevel.PROTECTED)
public class RecommendationRegionEntity {
    @Id @GeneratedValue(strategy = GenerationType.IDENTITY) @Column(name = "RECOMMENDATION_REGION_ID") private Long id;
    @Column(name = "RECOMMENDATION_ID", nullable = false) private Long recommendationId;
    @Column(name = "REGION_ID", nullable = false) private Long regionId;
    @Column(name = "RANKING", nullable = false) private Short ranking;
    @Column(name = "MATCH_SCORE", nullable = false) private Short matchScore;
    @Column(name = "ESTIMATED_RENT") private Long estimatedRent;
    @Column(name = "ESTIMATED_COMMUTE_MINUTES") private Integer estimatedCommuteMinutes;
    @Column(name = "SUMMARY", length = 500) private String summary;
    public RecommendationRegionEntity(Long recommendationId, Long regionId, short ranking, short matchScore,
                                      Long estimatedRent, Integer estimatedCommuteMinutes) {
        this.recommendationId = recommendationId;
        this.regionId = regionId;
        this.ranking = ranking;
        this.matchScore = matchScore;
        this.estimatedRent = estimatedRent;
        this.estimatedCommuteMinutes = estimatedCommuteMinutes;
    }
}
