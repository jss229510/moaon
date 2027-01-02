/*
 * Streams Maru's greeting or a confirmation of the commute fields extracted by OpenAI.
 */
package com.housing.domain.recommendation.controller;

import com.housing.domain.recommendation.dto.MaruWorkplaceSelection;
import com.housing.domain.recommendation.dto.NeighborhoodRecommendationRequest.TransportMode;
import com.housing.domain.recommendation.service.MaruOpenAiClient;
import com.housing.domain.recommendation.service.MaruOpenAiClient.CommuteInput;
import com.housing.domain.recommendation.service.MaruOpenAiClient.CommuteContext;
import com.housing.domain.recommendation.service.MaruOpenAiClient.CommuteField;
import com.housing.domain.recommendation.service.MaruOpenAiClient.HousingContext;
import com.housing.domain.recommendation.service.MaruOpenAiClient.HousingDecision;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.security.Principal;
import java.time.Duration;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.Executor;
import java.util.concurrent.FutureTask;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.SynchronousQueue;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;

import jakarta.annotation.PreDestroy;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.PositiveOrZero;
import jakarta.validation.constraints.Positive;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.web.bind.MethodArgumentNotValidException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

@RestController
public class MaruChatController {

    private static final Logger LOGGER = LoggerFactory.getLogger(MaruChatController.class);
    private static final ObjectMapper FACTS_READER = new ObjectMapper();
    private static final Executor NEXT_FRAGMENT =
            CompletableFuture.delayedExecutor(400, TimeUnit.MILLISECONDS);

    private final AccountRequestLimit requestLimit = new AccountRequestLimit(10);
    private final AccountRequestLimit memoryLimit = new AccountRequestLimit(120);
    private final ThreadPoolExecutor commuteWorkers = new ThreadPoolExecutor(
            0, 4, 60, TimeUnit.SECONDS, new SynchronousQueue<>());
    private final MaruOpenAiClient openAi;
    private final HttpClient coordinatorClient = HttpClient.newBuilder()
            .connectTimeout(Duration.ofSeconds(3)).followRedirects(HttpClient.Redirect.NEVER).build();

    @Value("${MARU_SERVICE_TOKEN:}")
    private String coordinatorToken;

    @Value("${MARU_COORDINATOR_PORT:8000}")
    private int coordinatorPort;

    public MaruChatController(MaruOpenAiClient openAi) {
        this.openAi = openAi;
    }

    @PreDestroy
    void stopCommuteWorkers() {
        commuteWorkers.shutdownNow();
    }

    @PostMapping(path = "/api/maru/chat/stream", consumes = MediaType.APPLICATION_JSON_VALUE,
            produces = MediaType.TEXT_EVENT_STREAM_VALUE)
    public ResponseEntity<SseEmitter> stream(@Valid @RequestBody ChatRequest request, Principal principal)
            throws IOException {
        if (principal == null) {
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED).build();
        }
        long retryAfterSeconds = requestLimit.retryAfterSeconds(principal.getName());
        if (retryAfterSeconds > 0) {
            return ResponseEntity.status(HttpStatus.TOO_MANY_REQUESTS)
                    .header(HttpHeaders.RETRY_AFTER, Long.toString(retryAfterSeconds))
                    .build();
        }

        String message = request.message().strip();
        if (request.reviewContext() != null) {
            return streamReply(emitter -> sendReviewSummary(emitter, request.reviewContext()));
        }
        if (Boolean.TRUE.equals(request.explainRecommendation())) {
            // 설명용 요청은 추천 결과 요약 JSON만 받습니다. 다른 문장을 OpenAI로 보내는 통로가 되지 않게 합니다.
            if (!validExplanationFacts(message)) {
                return ResponseEntity.badRequest().build();
            }
            return streamReply(emitter -> sendRecommendationExplanation(emitter, message));
        }
        if (message.length() > 140) {
            return ResponseEntity.badRequest().build();
        }
        if (Boolean.TRUE.equals(request.interpretPreferences())) {
            return streamReply(emitter -> sendPreferenceReply(emitter, message));
        }
        if (request.housingContext() != null) {
            return streamReply(emitter -> sendHousingReply(emitter, message, request.housingContext()));
        }
        if (Boolean.TRUE.equals(request.walkingLimit())) {
            return streamReply(emitter -> sendWalkingReply(emitter, message));
        }
        return "시작하기".equals(message) ? greeting()
                : streamReply(emitter -> sendCommuteReply(emitter, message, request.commuteContext()));
    }

    @PostMapping(path = "/api/my/maru/conversations", produces = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<byte[]> createConversation(
            @RequestHeader(HttpHeaders.AUTHORIZATION) String userAuthorization, Principal principal) {
        return forwardCoordinator("/internal/ai/v1/conversations", "{}".getBytes(java.nio.charset.StandardCharsets.UTF_8),
                userAuthorization, principal);
    }

    @GetMapping(path = "/api/my/maru/conversations/{conversationId}", produces = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<byte[]> restoreConversation(
            @PathVariable UUID conversationId,
            @RequestHeader(HttpHeaders.AUTHORIZATION) String userAuthorization, Principal principal) {
        return forwardCoordinator("/internal/ai/v1/conversations/" + conversationId, null, userAuthorization, principal);
    }

    @PostMapping(path = "/api/my/maru/conversations/{conversationId}/turns",
            consumes = MediaType.APPLICATION_JSON_VALUE, produces = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<byte[]> sendWorkplaceTurn(
            @PathVariable UUID conversationId, @Valid @RequestBody WorkplaceTurnRequest request,
            @RequestHeader(HttpHeaders.AUTHORIZATION) String userAuthorization, Principal principal) {
        try {
            Map<String, Object> payload = new HashMap<>(Map.of(
                    "request_id", request.requestId(),
                    "expected_revision", request.expectedRevision(),
                    "message", request.message(),
                    "workplaceSelection", request.workplaceSelection()));
            if (request.conditionDecision() != null) payload.put("condition_decision", request.conditionDecision());
            if (request.transportMode() != null) {
                payload.put("transportMode", request.transportMode().name());
            }
            if (request.maxCommuteMinutes() != null) {
                payload.put("maxCommuteMinutes", request.maxCommuteMinutes());
            }
            if (request.maxStraightLineDistanceMeters() != null) {
                payload.put("maxStraightLineDistanceMeters", request.maxStraightLineDistanceMeters());
            }
            byte[] body = FACTS_READER.writeValueAsBytes(payload);
            return forwardCoordinator("/internal/ai/v1/conversations/" + conversationId + "/turns",
                    body, userAuthorization, principal);
        } catch (JacksonException failure) {
            return ResponseEntity.status(HttpStatus.BAD_GATEWAY).build();
        }
    }

    public record SavedHomeSelection(@NotBlank @Size(max = 128) String selectedId, UUID workflowId,
            @Size(max = 500) String userRequest, @Size(max = 40) String policyTopic, Boolean topicRequired, @Size(max = 12) java.util.List<@NotBlank @Size(max = 40) String> excludedTopics) {}

    @PostMapping("/api/my/maru/policies/selected-home")
    public ResponseEntity<byte[]> savedHomePolicies(@Valid @RequestBody SavedHomeSelection selection,
            @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization, Principal principal) {
        try {
            var data = policySelection(selection.selectedId(), selection.userRequest(), selection.policyTopic(), selection.topicRequired(), selection.excludedTopics());
            if (selection.workflowId() != null) data.put("workflow_id", selection.workflowId());
            byte[] body = FACTS_READER.writeValueAsBytes(data);
            return forwardCoordinator("/internal/ai/v1/policies/selected-home", body, authorization, principal);
        } catch (JacksonException failure) {
            return ResponseEntity.badRequest().build();
        }
    }

    @GetMapping("/api/my/maru/first-stage-preparation")
    public ResponseEntity<byte[]> firstStagePreparation(@RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
                                                         Principal principal) {
        return forwardCoordinator("/internal/ai/v1/first-stage-preparation", null, authorization, principal);
    }

    @PostMapping(path = "/api/my/maru/journey/memory", consumes = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<byte[]> journeyMemory(@RequestBody byte[] body,
            @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization, Principal principal) {
        if (body.length > 72 * 1024) return ResponseEntity.status(HttpStatus.PAYLOAD_TOO_LARGE).build();
        return forwardCoordinator("/internal/ai/v1/journey/memory", body, authorization, principal);
    }

    @PostMapping(path = "/api/my/maru/journey/listings", consumes = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<byte[]> journeyListings(@RequestBody byte[] body,
            @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization, Principal principal) {
        return forwardCoordinator("/internal/ai/v1/journey/listings", body, authorization, principal, true);
    }

    public record JourneyRouteRequest(@NotBlank @Size(max = 500) String message, UUID workflowId) {}

    @PostMapping(path = "/api/my/maru/journey/route", consumes = MediaType.APPLICATION_JSON_VALUE,
            produces = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<byte[]> routeJourney(@Valid @RequestBody JourneyRouteRequest request,
            @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization, Principal principal) {
        try {
            var data = new java.util.HashMap<String, Object>();
            data.put("message", request.message().strip());
            if (request.workflowId() != null) data.put("workflow_id", request.workflowId());
            byte[] body = FACTS_READER.writeValueAsBytes(data);
            return forwardCoordinator("/internal/ai/v1/journey/route", body, authorization, principal);
        } catch (JacksonException failure) {
            return ResponseEntity.status(HttpStatus.BAD_GATEWAY).build();
        }
    }

    public record SearchCriteria(@Size(max = 80) String region, @PositiveOrZero @jakarta.validation.constraints.Max(1000000) Integer rent_manwon,
            @PositiveOrZero @jakarta.validation.constraints.Max(10000000) Integer deposit_manwon, @Size(max = 100) String workplace,
            @Size(max = 12) String commute_mode, @jakarta.validation.constraints.Min(1) @jakarta.validation.constraints.Max(1440) Integer commute_minutes) {}

    public record JourneyTurn(@NotNull UUID requestId, @NotNull @PositiveOrZero Long expectedRevision,
                              @Size(min = 1, max = 128) String selectedId, UUID offerRequestId, @Valid SearchCriteria searchCriteria, @Size(max = 500) String userRequest, @Size(max = 40) String policyTopic, Boolean topicRequired, @Size(max = 12) java.util.List<@NotBlank @Size(max = 40) String> excludedTopics) {}

    private static Map<String, Object> policySelection(String id, String request, String topic, Boolean required, java.util.List<String> excluded) {
        var data = new java.util.HashMap<String, Object>();
        if (id != null) data.put("selected_id", id);
        if (excluded != null && !excluded.isEmpty()) data.put("excluded_topics", excluded);
        if (request != null && !request.isBlank()) data.put("user_request", request);
        if (Boolean.TRUE.equals(required)) data.put("topic_required", true);
        if (topic != null && !topic.isBlank()) data.put("policy_topic", topic);
        return data;
    }

    @PostMapping("/api/my/maru/conversations/{conversationId}/journey")
    public ResponseEntity<byte[]> journeyTurn(@PathVariable UUID conversationId, @Valid @RequestBody JourneyTurn input,
                                              @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization, Principal principal) {
        boolean searching = input.selectedId() == null;
        if (searching != (input.offerRequestId() == null)) return ResponseEntity.badRequest().build();
        try {
            Map<String, Object> journey = policySelection(input.selectedId(), input.userRequest(), input.policyTopic(), input.topicRequired(), input.excludedTopics());
            if (searching && input.searchCriteria() != null) journey.put("search_criteria", input.searchCriteria());
            if (!searching) journey.put("offer_request_id", input.offerRequestId());
            byte[] body = FACTS_READER.writeValueAsBytes(Map.of(
                    "request_id", input.requestId(), "expected_revision", input.expectedRevision(),
                    "message", searching ? "매물 검색" : "정책 분석",
                    "journey", journey));
            return forwardCoordinator("/internal/ai/v1/conversations/" + conversationId + "/turns", body, authorization, principal);
        } catch (JacksonException failure) {
            return ResponseEntity.status(HttpStatus.BAD_REQUEST).build();
        }
    }

    @PostMapping(path = "/api/my/maru/ranking", consumes = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<byte[]> startMaruRanking(@RequestBody byte[] body,
            @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization, Principal principal) {
        return forwardCoordinator("/internal/ai/v1/journey/ranking", body, authorization, principal, true);
    }

    @PostMapping(path = "/api/my/maru/policies/questions", consumes = MediaType.APPLICATION_JSON_VALUE,
            produces = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<byte[]> askPolicyQuestion(@Valid @RequestBody PolicyQuestionRequest request,
            @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization, Principal principal) {
        try {
            byte[] body = FACTS_READER.writeValueAsBytes(Map.of(
                    "pan_id", request.panId(), "question", request.question()));
            return forwardCoordinator("/internal/ai/v1/policies/questions", body, authorization, principal, true);
        } catch (JacksonException failure) {
            return ResponseEntity.status(HttpStatus.BAD_GATEWAY).build();
        }
    }

    public record PolicyQuestionRequest(
            @NotBlank @Pattern(regexp = "[0-9]{1,40}") String panId,
            @NotBlank @Size(max = 500) String question) {}

    @PostMapping(path = "/api/my/maru/ranking/{runId}/answer", consumes = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<byte[]> answerMaruRanking(@PathVariable UUID runId, @RequestBody byte[] body,
            @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization, Principal principal) {
        return forwardCoordinator("/internal/ai/v1/journey/ranking/" + runId + "/answer",
                body, authorization, principal, true);
    }

    private ResponseEntity<byte[]> forwardCoordinator(String path, byte[] body,
            String userAuthorization, Principal principal) {
        return forwardCoordinator(path, body, userAuthorization, principal, false);
    }

    private ResponseEntity<byte[]> forwardCoordinator(String path, byte[] body,
            String userAuthorization, Principal principal, boolean specialistRanking) {
        if (principal == null || userAuthorization == null || !userAuthorization.startsWith("Bearer ")) {
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED).build();
        }
        if (coordinatorToken == null || coordinatorToken.length() < 32
                || coordinatorPort < 1 || coordinatorPort > 65535) {
            return ResponseEntity.status(HttpStatus.SERVICE_UNAVAILABLE).build();
        }
        // 조건 체크포인트는 모델을 호출하지 않는다. 입력 중 저장이 모델 요청 한도를 소진하지 않게 한다.
        var limit = path.equals("/internal/ai/v1/journey/memory") ? memoryLimit : requestLimit;
        long retryAfterSeconds = limit.retryAfterSeconds(principal.getName());
        if (retryAfterSeconds > 0) {
            return ResponseEntity.status(HttpStatus.TOO_MANY_REQUESTS)
                    .header(HttpHeaders.RETRY_AFTER, Long.toString(retryAfterSeconds)).build();
        }

        try {
            URI destination = URI.create("http://127.0.0.1:" + coordinatorPort + path);
            if (specialistRanking && body != null && body.length > 16 * 1024) {
                return ResponseEntity.status(HttpStatus.PAYLOAD_TOO_LARGE).build();
            }
            HttpRequest.Builder forwarded = HttpRequest.newBuilder(destination)
                    .timeout(Duration.ofSeconds(path.equals("/internal/ai/v1/policies/questions")
                            ? 310 : specialistRanking ? 105 : 30))
                    .header(HttpHeaders.CONTENT_TYPE, MediaType.APPLICATION_JSON_VALUE)
                    .header(HttpHeaders.AUTHORIZATION, "Bearer " + coordinatorToken)
                    .header("X-Authenticated-User", principal.getName())
                    .header("X-User-Authorization", userAuthorization);
            if (specialistRanking) forwarded.version(HttpClient.Version.HTTP_1_1);
            if (body == null) forwarded.GET();
            else forwarded.POST(HttpRequest.BodyPublishers.ofByteArray(body));
            var response = coordinatorClient.send(forwarded.build(), HttpResponse.BodyHandlers.ofByteArray());
            int status = response.statusCode();
            if ((status >= 200 && status < 300) || (status >= 400 && status < 600)) {
                return ResponseEntity.status(status).contentType(MediaType.APPLICATION_JSON).body(response.body());
            }
            return ResponseEntity.status(HttpStatus.BAD_GATEWAY).build();
        } catch (java.net.http.HttpTimeoutException timeout) {
            return ResponseEntity.status(HttpStatus.GATEWAY_TIMEOUT).build();
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            return ResponseEntity.status(HttpStatus.SERVICE_UNAVAILABLE).build();
        } catch (IOException | IllegalArgumentException failure) {
            return ResponseEntity.status(HttpStatus.BAD_GATEWAY).build();
        }
    }

    public record WorkplaceTurnRequest(
            @NotNull UUID requestId,
            @NotNull @PositiveOrZero Long expectedRevision,
            @NotBlank @Size(max = 2000) String message,
            @NotNull @Valid MaruWorkplaceSelection workplaceSelection,
            @Pattern(regexp = "confirm|cancel") String conditionDecision,
            TransportMode transportMode,
            @Positive Integer maxCommuteMinutes,
            @Positive Integer maxStraightLineDistanceMeters
    ) {}

    private static final Set<String> FACT_KEYS = Set.of("rankType", "primary", "comparison", "walkingTieBreak", "criteria");
    private static final Set<String> CANDIDATE_KEYS = Set.of("name", "score", "rank");
    private static final Set<String> CRITERION_KEYS = Set.of("name", "primary", "other", "higher");
    private static final int MAX_FACT_TEXT = 120;

    static boolean validExplanationFacts(String message) {
        JsonNode facts;
        try {
            facts = FACTS_READER.readTree(message);
        } catch (JacksonException | IllegalArgumentException invalid) {
            return false;
        }
        if (facts == null || !facts.isObject() || !onlyKeys(facts, FACT_KEYS)
                || !shortText(facts.path("rankType")) || !candidate(facts.path("primary"), false)
                || !candidate(facts.path("comparison"), true)) {
            return false;
        }
        JsonNode tieBreak = facts.path("walkingTieBreak");
        if (!tieBreak.isMissingNode() && !tieBreak.isBoolean()) {
            return false;
        }
        JsonNode criteria = facts.path("criteria");
        if (!criteria.isArray() || criteria.size() > 3) {
            return false;
        }
        for (JsonNode criterion : criteria) {
            if (!criterion.isObject() || !onlyKeys(criterion, CRITERION_KEYS) || !shortText(criterion.path("name"))
                    || !optionalText(criterion.path("primary")) || !optionalText(criterion.path("other"))
                    || !optionalText(criterion.path("higher"))) {
                return false;
            }
        }
        return true;
    }

    private static boolean candidate(JsonNode node, boolean optional) {
        if (optional && (node.isMissingNode() || node.isNull())) {
            return true;
        }
        return node.isObject() && onlyKeys(node, CANDIDATE_KEYS) && shortText(node.path("name"))
                && (node.path("score").isNull() || node.path("score").isInt())
                && (node.path("rank").isNull() || node.path("rank").isInt());
    }

    private static boolean onlyKeys(JsonNode node, Set<String> allowed) {
        return node.properties().stream().allMatch(entry -> allowed.contains(entry.getKey()));
    }

    private static boolean shortText(JsonNode node) {
        return node.isString() && !node.asString().isBlank() && node.asString().length() <= MAX_FACT_TEXT;
    }

    private static boolean optionalText(JsonNode node) {
        return node.isMissingNode() || node.isNull() || (node.isString() && node.asString().length() <= MAX_FACT_TEXT);
    }

    private ResponseEntity<SseEmitter> greeting() throws IOException {
        SseEmitter emitter = new SseEmitter(5_000L);
        AtomicBoolean closed = new AtomicBoolean();
        emitter.onCompletion(() -> closed.set(true));
        emitter.onError(error -> closed.set(true));
        emitter.onTimeout(() -> {
            closed.set(true);
            emitter.complete();
        });

        sendText(emitter, "안녕하세요, 마루예요! ");
        NEXT_FRAGMENT.execute(() -> finishPreview(emitter, closed));
        return ResponseEntity.ok().contentType(MediaType.TEXT_EVENT_STREAM).body(emitter);
    }

    private ResponseEntity<SseEmitter> streamReply(java.util.function.Consumer<SseEmitter> sendReply) throws IOException {
        SseEmitter emitter = new SseEmitter(15_000L);
        FutureTask<Void> work = new FutureTask<>(() -> {
            sendReply.accept(emitter);
            return null;
        });
        emitter.onCompletion(() -> work.cancel(true));
        emitter.onError(error -> work.cancel(true));
        emitter.onTimeout(() -> {
            work.cancel(true);
            emitter.complete();
        });

        emitter.send(SseEmitter.event().comment("working"));
        try {
            commuteWorkers.execute(work);
        } catch (RejectedExecutionException busy) {
            work.cancel(false);
            return ResponseEntity.status(HttpStatus.SERVICE_UNAVAILABLE)
                    .header(HttpHeaders.RETRY_AFTER, "1")
                    .build();
        }
        return ResponseEntity.ok().contentType(MediaType.TEXT_EVENT_STREAM).body(emitter);
    }

    private void sendReviewSummary(SseEmitter emitter, ReviewContext context) {
        try {
            var result = openAi.summarizeSampleReviews(FACTS_READER.writeValueAsString(context));
            if (!Thread.currentThread().isInterrupted() && result.isPresent()) {
                sendText(emitter, result.get());
                finishStream(emitter);
                return;
            }
        } catch (IOException disconnected) {
            emitter.complete();
            return;
        } catch (IllegalStateException | IllegalArgumentException unavailable) {
            LOGGER.warn("Maru sample review summary unavailable ({})", unavailable.getClass().getSimpleName());
        }
        emitter.complete();
    }

    private void sendRecommendationExplanation(SseEmitter emitter, String facts) {
        try {
            openAi.streamRecommendationExplanation(facts, delta -> {
                try {
                    sendText(emitter, delta);
                } catch (IOException disconnected) {
                    throw new UncheckedIOException(disconnected);
                }
            });
            if (!Thread.currentThread().isInterrupted()) {
                finishStream(emitter);
            }
        } catch (UncheckedIOException | IOException disconnected) {
            emitter.complete();
        } catch (IllegalStateException | IllegalArgumentException error) {
            if (!Thread.currentThread().isInterrupted()) {
                LOGGER.warn("Maru explanation stream ended ({})", error.getClass().getSimpleName());
            }
            emitter.complete();
        }
    }

    private void sendHousingReply(SseEmitter emitter, String message, HousingContext context) {
        Optional<HousingDecision> decision;
        try {
            decision = openAi.interpretHousing(message, context);
        } catch (IllegalStateException | IllegalArgumentException unavailable) {
            LOGGER.warn("Maru housing interpretation failed ({})", unavailable.getClass().getSimpleName());
            decision = Optional.empty();
        }
        if (Thread.currentThread().isInterrupted()) {
            return;
        }
        try {
            if (decision.isPresent()) {
                emitter.send(SseEmitter.event().name("housing").data(decision.get(), MediaType.APPLICATION_JSON));
            } else {
                sendText(emitter, "저장한 조건을 그대로 쓸지, 보증금이나 월세를 얼마로 바꿀지 알려주세요.");
            }
            finishStream(emitter);
        } catch (IOException | IllegalStateException disconnected) {
            emitter.complete();
        }
    }

    private void sendPreferenceReply(SseEmitter emitter, String message) {
        var suggestion = interpretJourneyPreferences(message);
        if (Thread.currentThread().isInterrupted()) return;
        try {
            if (suggestion.isPresent()) {
                emitter.send(SseEmitter.event().name("preferences").data(suggestion.get(), MediaType.APPLICATION_JSON));
            }
            finishStream(emitter);
        } catch (IOException | IllegalStateException disconnected) {
            emitter.complete();
        }
    }

    private Optional<MaruOpenAiClient.PreferenceSuggestion> interpretJourneyPreferences(String message) {
        if (coordinatorToken == null || coordinatorToken.length() < 32
                || coordinatorPort < 1 || coordinatorPort > 65535) {
            LOGGER.warn("Maru preference service is not configured");
            return Optional.empty();
        }

        try {
            URI destination = URI.create("http://127.0.0.1:" + coordinatorPort
                    + "/internal/ai/v1/journey/preferences");
            byte[] body = FACTS_READER.writeValueAsBytes(Map.of("message", message));
            HttpRequest request = HttpRequest.newBuilder(destination).version(HttpClient.Version.HTTP_1_1).timeout(Duration.ofSeconds(11))
                    .header(HttpHeaders.CONTENT_TYPE, MediaType.APPLICATION_JSON_VALUE)
                    .header(HttpHeaders.AUTHORIZATION, "Bearer " + coordinatorToken)
                    .POST(HttpRequest.BodyPublishers.ofByteArray(body)).build();
            var response = coordinatorClient.send(request, HttpResponse.BodyHandlers.ofByteArray());
            if (response.statusCode() != 200 || response.body().length > 16 * 1024) {
                LOGGER.warn("Maru preference service returned an unusable response (status {})", response.statusCode());
                return Optional.empty();
            }
            var suggestion = FACTS_READER.readValue(response.body(), MaruOpenAiClient.PreferenceSuggestion.class);
            return Optional.ofNullable(suggestion).filter(result -> result.cards() != null);
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            return Optional.empty();
        } catch (IOException | IllegalArgumentException | JacksonException failure) {
            LOGGER.warn("Maru preference service failed ({})", failure.getClass().getSimpleName());
            return Optional.empty();
        }
    }

    private void sendWalkingReply(SseEmitter emitter, String message) {
        Optional<Integer> minutes;
        try {
            minutes = openAi.interpretWalkingLimit(message);
        } catch (IllegalStateException | IllegalArgumentException unavailable) {
            LOGGER.warn("Maru walking interpretation failed ({})", unavailable.getClass().getSimpleName());
            minutes = Optional.empty();
        }
        if (Thread.currentThread().isInterrupted()) {
            return;
        }
        try {
            sendText(emitter, minutes.map(value -> "걸어서 " + value + "분 안이면 괜찮으신 거죠?")
                    .orElse("원하는 도보 시간을 다시 알려주세요. 예를 들어, 도보 10분 이내라고 적어주세요."));
            if (minutes.isPresent()) {
                emitter.send(SseEmitter.event().name("walking").data(Map.of("minutes", minutes.get())));
            }
            finishStream(emitter);
        } catch (IOException | IllegalStateException disconnected) {
            emitter.complete();
        }
    }

    private void sendCommuteReply(SseEmitter emitter, String message, CommuteContext context) {
        Optional<CommuteInput> commute;
        String reply;
        try {
            commute = context == null ? openAi.interpretCommute(message) : openAi.interpretCommute(message, context);
            reply = commute.map(input -> confirmation(context == null ? input : new CommuteInput(
                            input.transportMode() == null ? context.transportMode() : input.transportMode(),
                            input.maxCommuteMinutes() == null ? context.maxCommuteMinutes() : input.maxCommuteMinutes())))
                    .orElse(context == null ? "교통수단과 편도 시간을 다시 알려주세요."
                            : context.field() == CommuteField.TIME ? "편도 시간만 알려주세요. 예를 들어 30분이에요."
                            : "주로 이용할 교통수단을 알려주세요. 예를 들어 버스예요.");
        } catch (IllegalStateException | IllegalArgumentException unavailable) {
            if (Thread.currentThread().isInterrupted()) {
                return;
            }
            LOGGER.warn("Maru commute interpretation failed ({})", unavailable.getClass().getSimpleName());
            commute = Optional.empty();
            reply = "지금은 답변을 해석하기 어려워요. 잠시 후 다시 시도하거나 교통수단과 시간을 직접 골라주세요.";
        }

        if (Thread.currentThread().isInterrupted()) {
            return;
        }
        try {
            sendText(emitter, reply);
            if (commute.isPresent()) {
                emitter.send(SseEmitter.event().name("commute")
                        .data(commute.get(), MediaType.APPLICATION_JSON));
            }
            finishStream(emitter);
        } catch (IOException | IllegalStateException disconnected) {
            // The servlet container handles the failed or closed connection.
        }
    }

    private static String confirmation(CommuteInput input) {
        String transport = input.transportMode() == null ? "" : switch (input.transportMode()) {
            case CAR -> "자차로";
            case BUS_ONLY -> "버스로";
            case SUBWAY_ONLY -> "지하철로";
            case TRANSIT -> "대중교통으로";
        };
        Integer minutes = input.maxCommuteMinutes();
        if (transport.isEmpty()) {
            return "편도 " + minutes + "분까지 괜찮으시군요. 어떤 교통수단을 이용하시나요?";
        }
        if (minutes == null) {
            return transport + " 출근하시는군요. 편도 몇 분까지 괜찮으세요?";
        }
        return transport + " 편도 " + minutes + "분까지 괜찮으신 거죠?";
    }

    @ExceptionHandler({MethodArgumentNotValidException.class, HttpMessageNotReadableException.class})
    public ResponseEntity<Void> invalidRequest(Exception error) {
        LOGGER.warn("Maru chat request rejected ({})", error.getClass().getSimpleName());
        return ResponseEntity.badRequest().build();
    }

    private static void finishPreview(SseEmitter emitter, AtomicBoolean closed) {
        if (closed.get()) {
            return;
        }

        try {
            sendText(emitter, "어디로 이사하시나요?");
            finishStream(emitter);
        } catch (IOException | IllegalStateException disconnected) {
            // The servlet container handles the failed or closed connection.
            closed.set(true);
        }
    }

    private static void finishStream(SseEmitter emitter) throws IOException {
        emitter.send(SseEmitter.event().name("done").data("{}", MediaType.APPLICATION_JSON));
        emitter.complete();
    }

    private static void sendText(SseEmitter emitter, String text) throws IOException {
        emitter.send(SseEmitter.event().name("message")
                .data(Map.of("text", text), MediaType.APPLICATION_JSON));
    }

    // This limit is local to one backend instance.
    private static final class AccountRequestLimit {
        private final int maxRequests;
        private AccountRequestLimit(int maxRequests) {
            this.maxRequests = maxRequests;
        }
        private static final int MAX_TRACKED_ACCOUNTS = 10_000;
        private static final long WINDOW_NANOS = TimeUnit.MINUTES.toNanos(1);
        private static final long SECOND_NANOS = TimeUnit.SECONDS.toNanos(1);

        private final Map<String, RequestWindow> windows = new HashMap<>();
        private long lastCleanup = System.nanoTime();

        private synchronized long retryAfterSeconds(String account) {
            long now = System.nanoTime();
            if (now - lastCleanup >= WINDOW_NANOS) {
                windows.values().removeIf(window -> now - window.startedAt >= WINDOW_NANOS);
                lastCleanup = now;
            }

            RequestWindow window = windows.get(account);
            if (window == null || now - window.startedAt >= WINDOW_NANOS) {
                if (window == null && windows.size() >= MAX_TRACKED_ACCOUNTS) {
                    return TimeUnit.NANOSECONDS.toSeconds(WINDOW_NANOS);
                }
                windows.put(account, new RequestWindow(now));
                return 0;
            }

            if (window.acceptedRequests >= maxRequests) {
                long remaining = WINDOW_NANOS - (now - window.startedAt);
                return (remaining + SECOND_NANOS - 1) / SECOND_NANOS;
            }
            window.acceptedRequests++;
            return 0;
        }

        private static final class RequestWindow {
            private final long startedAt;
            private int acceptedRequests = 1;

            private RequestWindow(long startedAt) {
                this.startedAt = startedAt;
            }
        }
    }

    public record ReviewContext(
            @NotNull @Size(min = 1, max = 5) List<@NotBlank @Size(max = 220) String> reviews,
            @NotNull @Size(max = 10) List<@NotBlank @Size(max = 80) String> preferences) {
    }

    public record ChatRequest(@NotBlank @Size(max = 480) String message, Boolean walkingLimit,
                              Boolean explainRecommendation, @Valid HousingContext housingContext,
                              @Valid CommuteContext commuteContext,
                              Boolean interpretPreferences,
                              @Valid MaruWorkplaceSelection workplaceSelection,
                              @Valid ReviewContext reviewContext) {
        public ChatRequest(String message, Boolean walkingLimit, Boolean explainRecommendation,
                           HousingContext housingContext, CommuteContext commuteContext) {
            this(message, walkingLimit, explainRecommendation, housingContext, commuteContext, null, null, null);
        }

        public ChatRequest(String message, Boolean walkingLimit, Boolean explainRecommendation,
                           HousingContext housingContext, CommuteContext commuteContext,
                           Boolean interpretPreferences, MaruWorkplaceSelection workplaceSelection) {
            this(message, walkingLimit, explainRecommendation, housingContext, commuteContext,
                    interpretPreferences, workplaceSelection, null);
        }

        public ChatRequest(String message) {
            this(message, null, null, null, null, null, null, null);
        }
    }
}
