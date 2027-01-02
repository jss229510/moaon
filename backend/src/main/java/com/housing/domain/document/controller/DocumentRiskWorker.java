package com.housing.domain.document.controller;

import com.housing.domain.document.service.DocumentRiskStore;
import jakarta.annotation.PreDestroy;
import java.time.Duration;
import java.util.UUID;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ResponseStatusException;

/** 브라우저와 독립적으로 작업을 확인한다. 사용자 인증은 실행 중에만 보유한다. */
@Component
@Slf4j
@RequiredArgsConstructor
class DocumentRiskWorker {
    private final DocumentRiskClient client;
    private final DocumentRiskStore store;
    private final java.util.concurrent.ScheduledExecutorService pool =
            Executors.newScheduledThreadPool(4, task -> {
                var thread = new Thread(task,"document-risk-poll");
                thread.setDaemon(true);
                return thread;
            });

    @PreDestroy void stop() { pool.shutdownNow(); }

    void watch(String login, String auth, String file, UUID job) {
        long deadline = System.nanoTime() + Duration.ofSeconds(310).toNanos();
        pool.execute(() -> poll(login,auth,file,job,deadline));
    }

    private void poll(String login, String auth, String file, UUID job, long deadline) {
        try {
            var response = client.forward(login,auth,file,job,false,null);
            var body = response.getBody();
            if (response.getStatusCode().is2xxSuccessful() && body != null) {
                String status = body.path("status").asString("");
                if ("COMPLETED".equals(status) && body.path("result").isObject()) {
                    store.finish(login,file,job,body.get("result"));
                    return;
                }
                if (!"PROCESSING".equals(status)) deadline = 0;
            } else if (response.getStatusCode().is4xxClientError()) deadline = 0;
        } catch (ResponseStatusException e) {
            if (e.getStatusCode().is4xxClientError()) deadline = 0;
        } catch (RuntimeException e) {
            log.warn("서류 분석 결과 처리 실패 ({})",e.getClass().getSimpleName());
            deadline = 0;
        }
        if (deadline != 0 && System.nanoTime() < deadline && !pool.isShutdown()) {
            long until = deadline;
            pool.schedule(() -> poll(login,auth,file,job,until),2,TimeUnit.SECONDS);
        } else {
            try { store.finish(login,file,job,null); }
            catch (RuntimeException e) { log.warn("서류 분석 종료 상태 기록 실패 ({})",e.getClass().getSimpleName()); }
        }
    }
}
