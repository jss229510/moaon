/** 추천 저장 비즈니스 로직을 처리합니다. */
package com.housing.global.recommendation;

import com.housing.domain.housingcondition.repository.HousingConditionRepository;
import com.housing.domain.recommendation.entity.RecommendationEntity;
import com.housing.domain.recommendation.entity.RecommendationRegionEntity;
import com.housing.domain.recommendation.repository.RecommendationRegionRepository;
import com.housing.domain.recommendation.repository.RecommendationRepository;
import com.housing.domain.region.repository.RegionRepository;
import com.housing.domain.user.repository.UserRepository;
import com.housing.global.auth.LocalAuthService;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

@Service
@RequiredArgsConstructor
public class RecommendationPersistenceService {
    private final LocalAuthService auth;
    private final UserRepository users;
    private final HousingConditionRepository conditions;
    private final RegionRepository regions;
    private final RecommendationRepository recommendations;
    private final RecommendationRegionRepository recommendationRegions;

    @Transactional
    public void storeIfMappable(String authorization, List<RegionResult> results) {
        if (authorization == null || !authorization.startsWith("Bearer ") || results.isEmpty()
                || results.size() > Short.MAX_VALUE) return;
        String loginId;
        try { loginId = auth.requireUser(authorization.substring(7)).userId(); }
        catch (ResponseStatusException expired) { return; }
        var user = users.findByLoginId(loginId);
        if (user.isEmpty()) return;
        var condition = conditions.findFirstByUserIdAndActiveOrderByUpdatedAtDesc(user.get().getId(), true);
        if (condition.isEmpty()) return;

        List<MatchedRegion> matched = new ArrayList<>();
        Set<Long> seen = new HashSet<>();
        for (RegionResult result : results) {
            var candidates = regions.findAllBySigungu(result.name());
            if (candidates.size() != 1 || !seen.add(candidates.get(0).getId())) return;
            matched.add(new MatchedRegion(candidates.get(0).getId(), result));
        }

        Long recommendationId = recommendations.save(new RecommendationEntity(
                user.get().getId(), condition.get().getId())).getId();
        for (int index = 0; index < matched.size(); index++) {
            RegionResult result = matched.get(index).result();
            recommendationRegions.save(new RecommendationRegionEntity(recommendationId,
                    matched.get(index).regionId(), (short) (index + 1),
                    (short) Math.max(0, Math.min(100, result.score())),
                    result.estimatedRent(), result.commuteMinutes()));
        }
    }

    public record RegionResult(String name, int score, Long estimatedRent, int commuteMinutes) { }
    private record MatchedRegion(Long regionId, RegionResult result) { }
}
