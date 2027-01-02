/** 회원의 알림 목록을 만들고 읽음 상태를 저장합니다. */
package com.housing.domain.notification.inbox;

import com.housing.domain.document.entity.DocumentReviewEntity;
import com.housing.domain.document.repository.DocumentReviewRepository;
import com.housing.domain.policy.dto.PolicyLibraryResponse;
import com.housing.domain.policy.repository.HousingPolicyRepository;
import com.housing.domain.policy.service.PolicyLibraryMapper;
import com.housing.domain.user.repository.UserRepository;
import com.housing.global.storage.LocalStateStore;
import com.housing.global.storage.UserStateRepository;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.format.DateTimeParseException;
import java.util.HashSet;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

/**
 * 알림은 따로 쌓아 두지 않고 요청할 때마다 저장된 일정·관심 정책·서류에서 만듭니다.
 * 저장하는 것은 읽은 알림의 ID뿐이며, 기존 user_states에 READ_KEY로 보관합니다.
 */
@Service
public class NotificationInboxService {
    static final String READ_KEY = "notificationReads";
    private static final int MAX_READS = 300;
    private static final ZoneId SEOUL = ZoneId.of("Asia/Seoul");

    private final UserRepository users;
    private final UserStateRepository states;
    private final LocalStateStore legacy;
    private final HousingPolicyRepository policies;
    private final DocumentReviewRepository documents;
    private final ObjectMapper mapper;
    private final Clock clock;

    @Autowired
    public NotificationInboxService(UserRepository users, UserStateRepository states, LocalStateStore legacy,
            HousingPolicyRepository policies, DocumentReviewRepository documents, ObjectMapper mapper) {
        this(users, states, legacy, policies, documents, mapper, Clock.system(SEOUL));
    }

    NotificationInboxService(UserRepository users, UserStateRepository states, LocalStateStore legacy,
            HousingPolicyRepository policies, DocumentReviewRepository documents, ObjectMapper mapper, Clock clock) {
        this.users = users;
        this.states = states;
        this.legacy = legacy;
        this.policies = policies;
        this.documents = documents;
        this.mapper = mapper;
        this.clock = clock;
    }

    @Transactional(readOnly = true)
    public List<NotificationItem> list(String loginId) {
        return users.findByLoginId(loginId).map(user -> current(loginId, user.getId())).orElseGet(List::of);
    }

    /** 지금 보이는 알림만 읽음으로 바꿉니다. 여러 탭에서 동시에 눌러도 서로 지우지 않도록 회원을 잠급니다. */
    @Transactional
    public List<NotificationItem> markRead(String loginId, Set<String> ids) {
        var user = users.lockByLoginId(loginId);
        if (user.isEmpty()) return List.of();
        Long userId = user.get().getId();
        List<NotificationItem> items = current(loginId, userId).stream()
                .map(item -> ids.contains(item.id()) ? item.asRead() : item).toList();
        var reads = new LinkedHashSet<>(strings(state(loginId, userId, READ_KEY)));
        boolean added = false;
        for (NotificationItem item : items) if (ids.contains(item.id())) added |= reads.add(item.id());
        if (added) {
            var saved = mapper.createArrayNode();
            reads.stream().skip(Math.max(0, reads.size() - MAX_READS)).forEach(saved::add);
            states.save(userId, READ_KEY, saved.toString());
        }
        return items;
    }

    private List<NotificationItem> current(String loginId, Long userId) {
        JsonNode settings = state(loginId, userId, "notifications");
        var reads = new HashSet<>(strings(state(loginId, userId, READ_KEY)));
        List<PolicyLibraryResponse.Item> saved = NotificationRules.enabled(settings, "policy")
                ? savedPolicies(strings(state(loginId, userId, "savedPolicies"))) : List.of();
        List<NotificationRules.FinishedDocument> finished = NotificationRules.enabled(settings, "document")
                ? documents.findAllByUserIdOrderByCreatedAtDesc(userId).stream().flatMap(file -> finished(file).stream()).toList()
                : List.of();
        Instant now = clock.instant();
        return NotificationRules.collect(state(loginId, userId, "journey"), saved, finished, settings,
                        LocalDate.ofInstant(now, SEOUL), now).stream()
                .map(item -> reads.contains(item.id()) ? item.asRead() : item).toList();
    }

    private List<PolicyLibraryResponse.Item> savedPolicies(List<String> ids) {
        if (ids.isEmpty()) return List.of();
        return policies.bookmarkPayloads(ids).stream().map(row -> {
            JsonNode payload = mapper.readTree(row.getPayload());
            return "lh".equals(row.getSourceCode()) ? PolicyLibraryMapper.lh(payload) : PolicyLibraryMapper.youth(payload);
        }).toList();
    }

    private Optional<NotificationRules.FinishedDocument> finished(DocumentReviewEntity file) {
        if (file.getRecognitionResult() == null || file.getRecognitionResult().isBlank()) return Optional.empty();
        JsonNode result = mapper.readTree(file.getRecognitionResult());
        // AI 위험 분석을 먼저 저장한 계약서는 요약이 끝나도 analysisStatus가 바뀌지 않습니다.
        if (!"COMPLETED".equals(result.path("analysisStatus").asString(""))
                && !result.path("openAiSummary").isObject()) return Optional.empty();
        try {
            // 이 기능이 생기기 전에 끝난 분석에는 시각이 없으므로 알리지 않습니다.
            return Optional.of(new NotificationRules.FinishedDocument(file.getStoredFileName(), file.getOriginalFileName(),
                    Instant.parse(result.path("analyzedAt").asString(""))));
        } catch (DateTimeParseException missing) {
            return Optional.empty();
        }
    }

    // 회원 상태 API와 같은 순서로 읽습니다: DB, 없으면 예전 로컬 파일.
    private JsonNode state(String loginId, Long userId, String key) {
        return states.find(userId, key).map(mapper::readTree)
                .orElseGet(() -> legacy.hasUser(loginId) ? legacy.getUserState(loginId).path(key) : mapper.createObjectNode());
    }

    private static List<String> strings(JsonNode value) {
        return value.isArray() ? value.valueStream().filter(JsonNode::isString).map(JsonNode::asString).distinct().toList()
                : List.of();
    }
}
