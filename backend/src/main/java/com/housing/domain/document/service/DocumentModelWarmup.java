package com.housing.domain.document.service;

import com.housing.domain.document.dto.DocumentClassificationDto;
import com.housing.domain.document.enums.ChecklistItemType;
import jakarta.annotation.PreDestroy;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.util.Set;
import java.util.concurrent.*;
import java.util.function.BooleanSupplier;
import java.util.function.LongSupplier;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

/** 초안 처리와 독립적으로 OCR Agent의 기존 예열 명령만 실행한다. */
@Component
final class DocumentModelWarmup {
    private static final Logger log = LoggerFactory.getLogger(DocumentModelWarmup.class);
    private final ExecutorService worker = Executors.newSingleThreadExecutor(r -> {
        Thread thread = new Thread(r, "document-model-warmup");
        thread.setDaemon(true);
        return thread;
    });
    private final boolean enabled;
    private final BooleanSupplier warmup;
    private final LongSupplier clock;
    private Future<Boolean> pending;
    private volatile long nextAttempt;

    @Autowired
    DocumentModelWarmup(@Value("${app.document.warmup-enabled:true}") boolean enabled) {
        this(enabled, DocumentModelWarmup::warmupOverSsh, System::nanoTime);
    }

    DocumentModelWarmup(boolean enabled, BooleanSupplier warmup, LongSupplier clock) {
        this.enabled = enabled;
        this.warmup = warmup;
        this.clock = clock;
    }

    static boolean supports(DocumentClassificationDto result, String itemId) {
        if (result.needsReview()) return false;
        var expected = switch (result.documentTypeCode()) {
            case LEASE_CONTRACT -> ChecklistItemType.LEASE_AGREEMENT;
            case REAL_ESTATE_REGISTER -> ChecklistItemType.PROPERTY_REGISTRY;
            case BUILDING_REGISTER -> ChecklistItemType.BUILDING_LEDGER;
            default -> null;
        };
        return expected != null && (itemId == null || expected.legacyId().equals(itemId))
                && result.requiresDetailedAnalysis(expected);
    }

    // 한 JVM에서 세 서류가 모델 하나를 공유한다. 대기열에 초안이나 사용자 정보를 넣지 않는다.
    synchronized Future<Boolean> request(DocumentClassificationDto result, String itemId) {
        if (!enabled || !supports(result, itemId) || worker.isShutdown()) return CompletableFuture.completedFuture(false);
        if (pending != null && (!pending.isDone() || clock.getAsLong() - nextAttempt < 0)) return pending;
        try {
            pending = worker.submit(this::run);
            return pending;
        } catch (RejectedExecutionException | SecurityException unavailable) {
            log.warn("서류 모델 예열을 예약하지 못했습니다.");
            return CompletableFuture.completedFuture(false);
        }
    }

    private boolean run() {
        boolean ready;
        try {
            ready = warmup.getAsBoolean();
        } catch (RuntimeException failure) {
            // 외부 명령의 출력이나 인증 관련 정보를 로그에 포함하지 않는다.
            ready = false;
        }
        nextAttempt = clock.getAsLong() + TimeUnit.SECONDS.toNanos(ready ? 300 : 30);
        if (ready) log.info("서류 모델 예열 완료");
        else if (!Thread.currentThread().isInterrupted())
            log.warn("서류 모델 예열 실패. 분석 요청 시 다시 연결합니다.");
        return ready;
    }

    static boolean warmupOverSsh() {
        String ssh = System.getenv("WINDIR") == null ? "ssh" :
                Path.of(System.getenv("WINDIR"), "System32", "OpenSSH", "ssh.exe").toString();
        var command = new ProcessBuilder(ssh, "-T", "-n", "-o", "BatchMode=yes",
                "-o", "StrictHostKeyChecking=yes", "-o", "UpdateHostKeys=no", "-o", "ConnectTimeout=10",
                "-o", "ClearAllForwardings=yes", "-o", "ForwardAgent=no",
                "-o", "ServerAliveInterval=20", "-o", "ServerAliveCountMax=3",
                "H200_Server", "python3 -B ~/moaon-h200-*/moaon-h200-v1/lease_api_v2/ocr_agent/lease_control.py Warmup")
                .redirectError(ProcessBuilder.Redirect.DISCARD);
        command.environment().keySet().removeIf(k -> !Set.of("PATH", "SYSTEMROOT", "WINDIR", "USERPROFILE",
                "HOME", "TEMP", "TMP", "SSH_AUTH_SOCK", "PROGRAMDATA").contains(k.toUpperCase(java.util.Locale.ROOT)));
        Process process = null;
        try {
            process = command.start();
            if (!process.waitFor(270, TimeUnit.SECONDS) || process.exitValue() != 0) return false;
            try (var output = process.getInputStream()) {
                return "READY".equals(new String(output.readNBytes(32), StandardCharsets.US_ASCII).strip());
            }
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            return false;
        } catch (IOException unavailable) {
            return false;
        } finally {
            if (process != null && process.isAlive()) process.destroyForcibly();
        }
    }

    @PreDestroy
    synchronized void shutdown() {
        worker.shutdownNow();
    }
}
