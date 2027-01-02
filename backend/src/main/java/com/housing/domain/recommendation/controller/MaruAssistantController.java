/*
 * 마이페이지 "마루에게 물어보기"의 질문을 maru-ai로 전달하고, 계정별 질문 횟수를 제한합니다.
 * 대화와 일정은 저장하지 않습니다. 일정은 사용자가 화면에서 확인한 뒤 기존 이사 계획에 저장됩니다.
 */
package com.housing.domain.recommendation.controller;

import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.security.Principal;
import java.time.Duration;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.function.LongSupplier;

import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

@RestController
@RequestMapping("/api/my/maru/assistant")
public class MaruAssistantController {

    private static final ObjectMapper MAPPER = new ObjectMapper();

    private final HttpClient client;
    private final String serviceToken;
    private final int port;
    private final QuestionLimit limit;

    @Autowired
    public MaruAssistantController(@Value("${MARU_SERVICE_TOKEN:}") String serviceToken,
            @Value("${MARU_COORDINATOR_PORT:8000}") int port,
            @Value("${MARU_ASSISTANT_MAX_QUESTIONS:10}") int maxQuestions,
            @Value("${MARU_ASSISTANT_RESET_MINUTES:60}") long resetMinutes) {
        this(HttpClient.newBuilder().version(HttpClient.Version.HTTP_1_1).connectTimeout(Duration.ofSeconds(3))
                .followRedirects(HttpClient.Redirect.NEVER).build(), serviceToken, port,
                new QuestionLimit(maxQuestions, Duration.ofMinutes(resetMinutes), System::nanoTime));
    }

    MaruAssistantController(HttpClient client, String serviceToken, int port, QuestionLimit limit) {
        this.client = client;
        this.serviceToken = serviceToken;
        this.port = port;
        this.limit = limit;
    }

    public record Turn(@NotNull @Pattern(regexp = "user|maru") String role, @NotBlank @Size(max = 600) String text) {}

    public record Question(@NotBlank @Size(max = 500) String message, @Size(max = 6) List<@NotNull @Valid Turn> history) {}

    /** resetInSeconds는 첫 질문을 하기 전이면 0입니다. */
    public record Usage(int limit, int remaining, long resetInSeconds) {}

    @GetMapping("/usage")
    public ResponseEntity<Usage> usage(Principal principal) {
        if (principal == null) return ResponseEntity.status(HttpStatus.UNAUTHORIZED).build();
        return ResponseEntity.ok().header(HttpHeaders.CACHE_CONTROL, "no-store").body(limit.usage(principal.getName()));
    }

    @PostMapping(consumes = MediaType.APPLICATION_JSON_VALUE, produces = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<?> ask(@Valid @RequestBody Question question,
            @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization, Principal principal) {
        if (principal == null || !authorization.startsWith("Bearer ")) {
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED).build();
        }
        if (serviceToken.length() < 32) return failure(HttpStatus.SERVICE_UNAVAILABLE, "SERVICE_NOT_CONFIGURED");

        String account = principal.getName();
        switch (limit.start(account)) {
            case BUSY -> { return failure(HttpStatus.CONFLICT, "USER_BUSY"); }
            case EXHAUSTED -> {
                return ResponseEntity.status(HttpStatus.TOO_MANY_REQUESTS)
                        .header(HttpHeaders.RETRY_AFTER, Long.toString(limit.usage(account).resetInSeconds()))
                        .body(Map.of("error_code", "ASSISTANT_LIMIT"));
            }
            case STARTED -> { }
        }
        boolean answered = false;
        try {
            byte[] body = MAPPER.writeValueAsBytes(Map.of("message", question.message().strip(),
                    "history", question.history() == null ? List.of() : question.history()));
            HttpRequest request = HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + "/internal/ai/v1/assistant"))
                    .timeout(Duration.ofSeconds(30))
                    .header(HttpHeaders.CONTENT_TYPE, MediaType.APPLICATION_JSON_VALUE)
                    .header(HttpHeaders.AUTHORIZATION, "Bearer " + serviceToken)
                    .header("X-Authenticated-User", account)
                    .header("X-User-Authorization", authorization)
                    .POST(HttpRequest.BodyPublishers.ofByteArray(body)).build();
            HttpResponse<byte[]> response = client.send(request, HttpResponse.BodyHandlers.ofByteArray());
            int status = response.statusCode();
            if (status == 200) {
                JsonNode answer = MAPPER.readTree(response.body());
                answered = true;
                limit.finish(account, true);
                return ResponseEntity.ok().header(HttpHeaders.CACHE_CONTROL, "no-store")
                        .body(Map.of("answer", answer, "usage", limit.usage(account)));
            }
            // 사용자 로그인 문제만 그대로 알리고, 서버 사이의 오류로 사용자를 로그아웃시키지 않습니다.
            if (status >= 400 && status < 600 && status != 401) {
                return ResponseEntity.status(status).contentType(MediaType.APPLICATION_JSON).body(response.body());
            }
            return failure(HttpStatus.BAD_GATEWAY, "AGENT_FAILED");
        } catch (java.net.http.HttpTimeoutException timeout) {
            return failure(HttpStatus.GATEWAY_TIMEOUT, "AGENT_TIMEOUT");
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            return failure(HttpStatus.SERVICE_UNAVAILABLE, "AGENT_UNAVAILABLE");
        } catch (IOException | JacksonException | IllegalArgumentException failed) {
            return failure(HttpStatus.BAD_GATEWAY, "AGENT_UNAVAILABLE");
        } finally {
            // 답을 받지 못한 질문은 횟수에서 빼지 않습니다.
            if (!answered) limit.finish(account, false);
        }
    }

    private static ResponseEntity<Map<String, String>> failure(HttpStatus status, String code) {
        return ResponseEntity.status(status).contentType(MediaType.APPLICATION_JSON).body(Map.of("error_code", code));
    }

    /** 첫 질문부터 정해진 시간 동안 답변을 maxQuestions번까지 허용합니다. 백엔드 한 대의 메모리에만 기록합니다. */
    static final class QuestionLimit {
        enum Start { STARTED, BUSY, EXHAUSTED }

        private static final class Window {
            private long startedAt;
            private int used;
            private boolean asking;
        }

        private final int maxQuestions;
        private final long windowNanos;
        private final LongSupplier clock;
        private final Map<String, Window> windows = new HashMap<>();

        QuestionLimit(int maxQuestions, Duration window, LongSupplier clock) {
            this.maxQuestions = Math.max(1, maxQuestions);
            this.windowNanos = Math.max(Duration.ofMinutes(1).toNanos(), window.toNanos());
            this.clock = clock;
        }

        synchronized Start start(String account) {
            clearExpired();
            Window window = windows.computeIfAbsent(account, key -> {
                Window created = new Window();
                created.startedAt = clock.getAsLong();
                return created;
            });
            if (window.asking) return Start.BUSY;
            if (window.used >= maxQuestions) return Start.EXHAUSTED;
            window.asking = true;
            return Start.STARTED;
        }

        synchronized void finish(String account, boolean answered) {
            Window window = windows.get(account);
            if (window == null) return;
            window.asking = false;
            if (answered) window.used++;
            else if (window.used == 0) windows.remove(account);
        }

        synchronized Usage usage(String account) {
            clearExpired();
            Window window = windows.get(account);
            if (window == null || window.used == 0) return new Usage(maxQuestions, maxQuestions, 0);
            long left = windowNanos - (clock.getAsLong() - window.startedAt);
            return new Usage(maxQuestions, Math.max(0, maxQuestions - window.used),
                    Math.max(1, (left + 999_999_999L) / 1_000_000_000L));
        }

        // 답변을 기다리는 동안에는 지우지 않아 같은 계정의 동시 질문을 막습니다.
        private void clearExpired() {
            long now = clock.getAsLong();
            windows.values().removeIf(window -> !window.asking && now - window.startedAt >= windowNanos);
        }
    }
}
