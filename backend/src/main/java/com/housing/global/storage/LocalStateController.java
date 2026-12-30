/** 로컬 상태 HTTP 요청을 처리합니다. */
package com.housing.global.storage;

import tools.jackson.databind.JsonNode;
import tools.jackson.databind.node.ObjectNode;
import com.housing.global.auth.LocalAuthService;
import com.housing.domain.user.repository.UserRepository;
import com.housing.domain.policy.repository.HousingPolicyRepository;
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
    private final HousingPolicyRepository housingPolicies;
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

    // 완료 확인은 레거시 파일이나 브라우저 캐시로 대체하지 않는다.
    @GetMapping("/journey-memory-records")
    @Transactional(readOnly = true)
    public ObjectNode memoryRecords(@RequestHeader("Authorization") String authorization) {
        var user = userRepository.findByLoginId(currentUserId(authorization));
        var result = objectMapper.createObjectNode();
        var homes = result.putArray("homes");
        var policies = result.putObject("policies");
        if (user.isEmpty()) return result;
        Long owner = user.get().getId();
        var journey = userStateRepository.find(owner, "journey").map(objectMapper::readTree)
                .orElse(objectMapper.createObjectNode());
        for (var region : journey.path("regions").properties()) {
            var group = region.getValue();
            for (var home : group.path("homes")) {
                var homeId = home.path("id");
                if (!homeId.isString()) continue;
                var receipts = group.path("homeTaskReceipts").properties().stream()
                        .filter(entry -> homeId.equals(entry.getValue())).map(java.util.Map.Entry::getKey).toList();
                if (receipts.isEmpty() && !homeId.equals(group.path("selectedId"))) continue;
                var item = homes.addObject().put("kind", "homes").put("region", region.getKey());
                for (String key : java.util.List.of("id", "title", "deposit", "rent")) item.set(key, home.path(key));
                var receiptIds = item.putArray("receiptIds");
                receipts.forEach(receiptIds::add);
            }
        }
        result.set("receipts", journey.path("policyTaskReceipts"));
        var ids = userStateRepository.find(owner, "savedPolicies").map(objectMapper::readTree)
                .filter(JsonNode::isArray).stream().flatMap(JsonNode::valueStream)
                .filter(JsonNode::isString).map(JsonNode::asString).distinct().toList();
        ids.forEach(id -> policies.put(id, id));
        if (!ids.isEmpty()) housingPolicies.bookmarkTitles(ids).forEach(row -> policies.put(row.getBookmarkId(), row.getTitle()));
        return result;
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
        var user = "savedPolicies".equals(key) ? userRepository.lockByLoginId(loginId) : userRepository.findByLoginId(loginId);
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

    @PutMapping("/savedPolicies/append")
    @Transactional
    public JsonNode appendSavedPolicies(@RequestHeader("Authorization") String authorization, @RequestBody JsonNode ids) {
        if (!ids.isArray() || ids.isEmpty() || ids.valueStream().anyMatch(id -> !id.isString() || id.asString().isBlank())) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "저장할 정책 ID를 확인해 주세요.");
        }
        String login = currentUserId(authorization);
        var user = userRepository.lockByLoginId(login).orElseThrow(() -> new ResponseStatusException(HttpStatus.CONFLICT));
        JsonNode existing = get(authorization, "savedPolicies");
        if (!existing.isNull() && (!existing.isArray() || existing.valueStream().anyMatch(id -> !id.isString()))) {
            throw new ResponseStatusException(HttpStatus.CONFLICT);
        }
        var merged = new java.util.LinkedHashSet<String>();
        existing.forEach(id -> merged.add(id.asString()));
        ids.forEach(id -> merged.add(id.asString()));
        var value = objectMapper.createArrayNode();
        merged.forEach(value::add);
        userStateRepository.save(user.getId(), "savedPolicies", value.toString());
        catalogStateSyncService.syncSavedPolicies(user.getId(), value);
        return value;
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
