/** 목록 상태를 동기화합니다. */
package com.housing.global.storage;

import com.housing.domain.favorite.entity.FavoriteEntity;
import com.housing.domain.favorite.repository.FavoriteRepository;
import com.housing.domain.policy.entity.SavedPolicyEntity;
import com.housing.domain.policy.entity.SavedPolicyId;
import com.housing.domain.policy.repository.HousingPolicyRepository;
import com.housing.domain.policy.repository.SavedPolicyRepository;
import com.housing.domain.region.repository.RegionRepository;
import java.util.HashSet;
import java.util.Set;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import tools.jackson.databind.JsonNode;

@Service
@RequiredArgsConstructor
public class CatalogStateSyncService {
    private final RegionRepository regions;
    private final FavoriteRepository favorites;
    private final HousingPolicyRepository policies;
    private final SavedPolicyRepository savedPolicies;

    public void syncFavorites(Long userId, JsonNode state) {
        if (!state.isArray()) return;
        Set<Long> desired = new HashSet<>();
        for (JsonNode item : state) {
            if (!item.isString()) return;
            var region = regions.findByDisplayName(item.asString().strip());
            if (region.isEmpty()) return;
            desired.add(region.get().getId());
        }
        favorites.findAllByUserIdOrderByCreatedAtDesc(userId).stream()
                .filter(row -> !desired.contains(row.getRegionId())).forEach(favorites::delete);
        for (Long regionId : desired) {
            if (!favorites.existsByUserIdAndRegionId(userId, regionId)) {
                favorites.save(new FavoriteEntity(userId, regionId));
            }
        }
    }

    public void syncSavedPolicies(Long userId, JsonNode state) {
        if (!state.isArray()) return;
        Set<Long> desired = new HashSet<>();
        for (JsonNode item : state) {
            if (!item.isString()) return;
            var matches = policies.findAllByExternalPolicyId(item.asString());
            if (matches.size() != 1) return;
            desired.add(matches.get(0).getId());
        }
        savedPolicies.findAllByIdUserIdOrderByCreatedAtDesc(userId).stream()
                .filter(row -> !desired.contains(row.getId().getPolicyId())).forEach(savedPolicies::delete);
        for (Long policyId : desired) {
            SavedPolicyId id = new SavedPolicyId(userId, policyId);
            if (!savedPolicies.existsById(id)) savedPolicies.save(new SavedPolicyEntity(userId, policyId));
        }
    }
}
