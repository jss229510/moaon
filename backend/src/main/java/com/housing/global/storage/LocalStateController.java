/** 로컬 상태 HTTP 요청을 처리합니다. */
package com.housing.global.storage;

import tools.jackson.databind.JsonNode;
import tools.jackson.databind.node.ObjectNode;
import com.housing.global.auth.LocalAuthService;
import com.housing.domain.user.repository.UserRepository;
import com.housing.domain.inquiry.service.InquiryStateSyncService;
import com.housing.domain.notification.service.NotificationStateSyncService;
import com.housing.domain.housingcondition.service.HousingConditionStateSyncService;
import com.housing.domain.movechecklist.service.MoveChecklistStateSyncService;
import com.housing.domain.document.service.DocumentFileService;
import com.housing.domain.comparison.service.ComparisonStateSyncService;
import com.housing.domain.journey.service.JourneyStateSyncService;
import tools.jackson.databind.ObjectMapper;
import java.util.Set;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;
import org.springframework.transaction.annotation.Transactional;

@RestController
@RequestMapping("/api/my/state")
@RequiredArgsConstructor
public class LocalStateController {

    private static final Set<String> ALLOWED_STATE_KEYS = Set.of(
            "profile",
            "conditions",
            "recentRegions",
            "favorites",
            "favoriteRegionMemos",
            "comparisons",
            "moveChecklist",
            "savedPolicies",
            "documents",
            "marketRegions",
            "contracts",
            "notifications",
            "journey",
            "inquiries"
    );

    private final LocalStateStore localStateStore;
    private final LocalAuthService localAuthService;
    private final UserRepository userRepository;
    private final UserStateRepository userStateRepository;
    private final InquiryStateSyncService inquiryStateSyncService;
    private final NotificationStateSyncService notificationStateSyncService;
    private final HousingConditionStateSyncService housingConditionStateSyncService;
    private final MoveChecklistStateSyncService moveChecklistStateSyncService;
    private final DocumentFileService documentFileService;
    private final CatalogStateSyncService catalogStateSyncService;
    private final ComparisonStateSyncService comparisonStateSyncService;
    private final JourneyStateSyncService journeyStateSyncService;
    private final ObjectMapper objectMapper;

    @GetMapping
    public ObjectNode getAll(@RequestHeader(value = "Authorization", required = false) String authorization) {
        String loginId = currentUserId(authorization);
        var user = userRepository.findByLoginId(loginId);
        if (user.isPresent()) {
            ObjectNode state = localStateStore.hasUser(loginId)
                    ? localStateStore.getUserState(loginId) : objectMapper.createObjectNode();
            state.remove("account");
            userStateRepository.findAll(user.get().getId())
                    .forEach((key, json) -> state.set(key, objectMapper.readTree(json)));
            return state;
        }
        ObjectNode state = localStateStore.getUserState(loginId);
        state.remove("account");
        return state;
    }

    @GetMapping("/{stateKey}")
    public JsonNode get(@RequestHeader(value = "Authorization", required = false) String authorization, @PathVariable String stateKey) {
        String loginId = currentUserId(authorization);
        String key = requireStateKey(stateKey);
        var user = userRepository.findByLoginId(loginId);
        if (user.isPresent()) {
            return userStateRepository.find(user.get().getId(), key)
                    .map(objectMapper::readTree)
                    .orElseGet(() -> {
                        if (localStateStore.hasUser(loginId)) {
                            JsonNode legacy = localStateStore.getUserState(loginId).get(key);
                            if (legacy != null) return legacy;
                        }
                        return objectMapper.createObjectNode().nullNode();
                    });
        }
        ObjectNode state = localStateStore.getUserState(loginId);
        JsonNode value = state.get(key);
        return value == null ? state.nullNode() : value;
    }

    @PutMapping("/{stateKey}")
    @Transactional
    public ResponseEntity<JsonNode> save(
            @RequestHeader(value = "Authorization", required = false) String authorization,
            @PathVariable String stateKey,
            @RequestBody JsonNode value
    ) {
        String key = requireStateKey(stateKey);
        String loginId = currentUserId(authorization);
        if ("favoriteRegionMemos".equals(key) && (!value.isObject() || value.properties().stream()
                .anyMatch(entry -> entry.getKey().isBlank() || !entry.getValue().isString()
                        || entry.getValue().asString().length() > 80))) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "지역 이름과 80자 이하의 메모가 필요합니다.");
        }
        var user = userRepository.findByLoginId(loginId);
        if (user.isPresent()) {
            Long userId = user.get().getId();
            boolean legacyOnly = localStateStore.hasUser(loginId) && userStateRepository.find(userId, key).isEmpty();
            if ("inquiries".equals(key)) {
                JsonNode previous = userStateRepository.find(userId, key)
                        .map(objectMapper::readTree)
                        .orElseGet(() -> localStateStore.hasUser(loginId)
                                ? localStateStore.getUserState(loginId).get(key) : null);
                inquiryStateSyncService.saveNew(userId, previous, value);
            }
            if (!legacyOnly && "notifications".equals(key)) notificationStateSyncService.save(userId, value);
            if (!legacyOnly && "conditions".equals(key)) housingConditionStateSyncService.saveComplete(userId, value);
            if (!legacyOnly && "moveChecklist".equals(key)) moveChecklistStateSyncService.replace(userId, value);
            if (!legacyOnly && "favorites".equals(key)) catalogStateSyncService.syncFavorites(userId, value);
            if (!legacyOnly && "savedPolicies".equals(key)) catalogStateSyncService.syncSavedPolicies(userId, value);
            if (!legacyOnly && "comparisons".equals(key)) comparisonStateSyncService.replace(userId, value);
            if (!legacyOnly && "journey".equals(key)) journeyStateSyncService.replace(userId, value);
            if ("contracts".equals(key)) documentFileService.linkContracts(userId, value);
            userStateRepository.save(userId, key, value.toString());
            return ResponseEntity.ok(value);
        }
        ObjectNode state = localStateStore.updateUserState(loginId, current -> {
            current.set(key, value);
            return current;
        });
        return ResponseEntity.ok(state.get(key));
    }

    private String currentUserId(String authorization) {
        if (authorization == null || !authorization.startsWith("Bearer ")) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "로그인 토큰이 필요합니다.");
        }
        return localAuthService.requireUser(authorization.substring(7)).userId();
    }

    private String requireStateKey(String stateKey) {
        if (!ALLOWED_STATE_KEYS.contains(stateKey)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "저장할 수 없는 상태 항목입니다.");
        }
        return stateKey;
    }
}
