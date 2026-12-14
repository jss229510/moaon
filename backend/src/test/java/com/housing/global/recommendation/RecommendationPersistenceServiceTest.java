/** 추천 저장 서비스 동작을 검증합니다. */
package com.housing.global.recommendation;

import static org.junit.jupiter.api.Assertions.assertEquals;

import com.housing.domain.housingcondition.entity.HousingConditionEntity;
import com.housing.domain.housingcondition.repository.HousingConditionRepository;
import com.housing.domain.recommendation.repository.RecommendationRegionRepository;
import com.housing.domain.recommendation.repository.RecommendationRepository;
import com.housing.domain.region.entity.RegionEntity;
import com.housing.domain.region.repository.RegionRepository;
import com.housing.domain.user.entity.UserEntity;
import com.housing.domain.user.repository.UserRepository;
import com.housing.global.auth.LocalAuthService;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.transaction.annotation.Transactional;

@SpringBootTest
@Transactional
class RecommendationPersistenceServiceTest {
    @Autowired private UserRepository users;
    @Autowired private HousingConditionRepository conditions;
    @Autowired private RegionRepository regions;
    @Autowired private RecommendationRepository recommendations;
    @Autowired private RecommendationRegionRepository recommendationRegions;
    @Autowired private LocalAuthService auth;
    @Autowired private PasswordEncoder passwords;
    @Autowired private RecommendationPersistenceService persistence;

    @Test
    void storesOnlyWhenRegionAndOwnerMatch() {
        String loginId = "test-" + UUID.randomUUID().toString().substring(0, 12);
        Long userId = users.saveAndFlush(UserEntity.builder().loginId(loginId)
                .email(loginId + "@example.invalid").password(passwords.encode("secret"))
                .nickname("Test").build()).getId();
        conditions.saveAndFlush(HousingConditionEntity.builder().userId(userId)
                .monthlyRentBudget(50L).dealType("MONTHLY").build());
        regions.saveAndFlush(RegionEntity.builder().sido("Seoul").sigungu("UniqueTown")
                .displayName("Seoul UniqueTown").build());
        String token = "Bearer " + auth.login(loginId, "secret").token();
        persistence.storeIfMappable(token, List.of(
                new RecommendationPersistenceService.RegionResult("Unknown", 80, 50L, 20)));
        assertEquals(0, recommendations.findAllByUserIdOrderByCreatedAtDesc(userId).size());

        persistence.storeIfMappable(token, List.of(
                new RecommendationPersistenceService.RegionResult("UniqueTown", 80, 50L, 20)));
        var saved = recommendations.findAllByUserIdOrderByCreatedAtDesc(userId);
        assertEquals(1, saved.size());
        assertEquals(1, recommendationRegions.findAllByRecommendationIdOrderByRankingAsc(saved.get(0).getId()).size());
    }
}
