/*
 * 마루 화면이 호출하는 동네 추천 API를 제공합니다.
 * 같은 경로에서 COMMUTE는 1차 통근 후보를, FINAL은 최종 추천을 요청합니다.
 * 요청 형식 검증은 컨트롤러에서 시작하고, 후보 판정과 순위 계산은 서비스에 위임합니다.
 */
package com.housing.domain.recommendation.controller;

import com.housing.domain.recommendation.dto.NeighborhoodRecommendationRequest;
import com.housing.domain.recommendation.dto.NeighborhoodRecommendationResponse;
import com.housing.domain.recommendation.dto.NeighborhoodRecommendationResponse.CandidateCatalog;
import com.housing.domain.recommendation.service.NeighborhoodRecommendationService;
import jakarta.annotation.PreDestroy;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.util.HashMap;
import java.util.Map;
import java.util.concurrent.FutureTask;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.Semaphore;
import java.util.concurrent.SynchronousQueue;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

@RestController
@RequestMapping("/api/recommendations/neighborhoods")
@RequiredArgsConstructor
public class NeighborhoodRecommendationController {

    private static final Logger LOGGER = LoggerFactory.getLogger(NeighborhoodRecommendationController.class);
    private static final int REQUESTS_PER_MINUTE = 24;
    // 한 사용자가 전체 한도를 다 쓰지 않도록 접속 주소별 한도를 따로 둡니다.
    private static final int REQUESTS_PER_CLIENT_PER_MINUTE = 8;
    private static final long WINDOW_NANOS = TimeUnit.MINUTES.toNanos(1);
    private static final int MAX_IN_FLIGHT = 4;
    private static final long STREAM_TIMEOUT_MILLIS = 120_000L;

    private final NeighborhoodRecommendationService recommendationService;
    private final Semaphore inFlight = new Semaphore(MAX_IN_FLIGHT);
    private final ThreadPoolExecutor streamWorkers = new ThreadPoolExecutor(
            0, MAX_IN_FLIGHT, 60, TimeUnit.SECONDS, new SynchronousQueue<>());
    private long windowStart = System.nanoTime();
    private int requestsInWindow;
    private final Map<String, ClientWindow> clientWindows = new HashMap<>();

    @GetMapping("/candidates")
    public CandidateCatalog candidates() {
        return recommendationService.candidateCatalog();
    }

    @GetMapping("/areas")
    public Map<String, String> searchAreas(@RequestParam(name = "provinceCode", required = false) String provinceCode) {
        return provinceCode == null ? recommendationService.searchProvinces() : recommendationService.searchDistricts(provinceCode);
    }

    @PostMapping
    public ResponseEntity<NeighborhoodRecommendationResponse> recommend(
            @Valid @RequestBody NeighborhoodRecommendationRequest request, HttpServletRequest http
    ) {
        if (!inFlight.tryAcquire()) {
            return ResponseEntity.status(503).header(HttpHeaders.RETRY_AFTER, "2").build();
        }
        try {
            if (!reserveRequest(http.getRemoteAddr())) {
                return ResponseEntity.status(429).header(HttpHeaders.RETRY_AFTER, "60").build();
            }
            return ResponseEntity.ok(recommendationService.recommend(request));
        } finally {
            inFlight.release();
        }
    }

    @PostMapping(path = "/stream", produces = MediaType.TEXT_EVENT_STREAM_VALUE)
    public ResponseEntity<SseEmitter> stream(@Valid @RequestBody NeighborhoodRecommendationRequest request,
                                             HttpServletRequest http) {
        if (request.stage() != NeighborhoodRecommendationRequest.Stage.FINAL) {
            return ResponseEntity.badRequest().build();
        }
        if (!inFlight.tryAcquire()) {
            return ResponseEntity.status(503).header(HttpHeaders.RETRY_AFTER, "2").build();
        }
        if (!reserveRequest(http.getRemoteAddr())) {
            inFlight.release();
            return ResponseEntity.status(429).header(HttpHeaders.RETRY_AFTER, "60").build();
        }

        SseEmitter emitter = new SseEmitter(STREAM_TIMEOUT_MILLIS);
        FutureTask<Void> work = new FutureTask<>(() -> {
            streamRecommendation(request, emitter);
            return null;
        });
        emitter.onCompletion(() -> work.cancel(true));
        emitter.onError(error -> work.cancel(true));
        emitter.onTimeout(() -> {
            work.cancel(true);
            emitter.complete();
        });

        try {
            streamWorkers.execute(() -> {
                try {
                    work.run();
                } finally {
                    inFlight.release();
                }
            });
        } catch (RejectedExecutionException busy) {
            inFlight.release();
            return ResponseEntity.status(503).header(HttpHeaders.RETRY_AFTER, "2").build();
        }

        return ResponseEntity.ok()
                .contentType(MediaType.TEXT_EVENT_STREAM)
                .cacheControl(CacheControl.noCache())
                .header("X-Accel-Buffering", "no")
                .body(emitter);
    }

    private void streamRecommendation(NeighborhoodRecommendationRequest request, SseEmitter emitter) {
        try {
            emitter.send(SseEmitter.event().comment("working"));
            NeighborhoodRecommendationResponse result = recommendationService.recommend(request,
                    progress -> sendEvent(emitter, "facility", progress));
            if (!Thread.currentThread().isInterrupted()) {
                sendEvent(emitter, "result", result);
                emitter.complete();
            }
        } catch (UncheckedIOException disconnected) {
            emitter.completeWithError(disconnected.getCause());
        } catch (IOException disconnected) {
            emitter.completeWithError(disconnected);
        } catch (RuntimeException exception) {
            if (Thread.currentThread().isInterrupted()) {
                return;
            }
            LOGGER.warn("Recommendation stream failed: {}", exception.getClass().getSimpleName());
            try {
                sendEvent(emitter, "error", Map.of("code", "RECOMMENDATION_FAILED"));
                emitter.complete();
            } catch (UncheckedIOException | IllegalStateException disconnected) {
                emitter.completeWithError(disconnected);
            }
        }
    }

    private static void sendEvent(SseEmitter emitter, String name, Object data) {
        try {
            emitter.send(SseEmitter.event().name(name).data(data, MediaType.APPLICATION_JSON));
        } catch (IOException exception) {
            throw new UncheckedIOException(exception);
        }
    }

    @PreDestroy
    void stopStreamWorkers() {
        streamWorkers.shutdownNow();
    }

    private synchronized boolean reserveRequest(String client) {
        long now = System.nanoTime();
        if (now - windowStart >= WINDOW_NANOS) {
            windowStart = now;
            requestsInWindow = 0;
            clientWindows.values().removeIf(window -> now - window.startedAt >= WINDOW_NANOS);
        }
        ClientWindow window = clientWindows.computeIfAbsent(client == null ? "" : client, key -> new ClientWindow(now));
        if (now - window.startedAt >= WINDOW_NANOS) {
            window.startedAt = now;
            window.requests = 0;
        }
        if (requestsInWindow >= REQUESTS_PER_MINUTE || window.requests >= REQUESTS_PER_CLIENT_PER_MINUTE) {
            return false;
        }
        requestsInWindow++;
        window.requests++;
        return true;
    }

    private static final class ClientWindow {
        private long startedAt;
        private int requests;

        private ClientWindow(long startedAt) {
            this.startedAt = startedAt;
        }
    }
}
