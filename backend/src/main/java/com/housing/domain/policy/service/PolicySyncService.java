package com.housing.domain.policy.service;

import jakarta.annotation.PreDestroy;

import java.nio.file.Path;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.TimeUnit;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

@Service
public class PolicySyncService {

    private final JdbcTemplate jdbcTemplate;
    private final Path projectRoot;

    private final ExecutorService executor =
            Executors.newFixedThreadPool(2);

    public PolicySyncService(
            JdbcTemplate jdbcTemplate,
            @Value("${POLICY_PROJECT_ROOT:..}") String projectRoot
    ) {
        this.jdbcTemplate = jdbcTemplate;
        this.projectRoot = Path.of(projectRoot)
                .toAbsolutePath()
                .normalize();
    }

    public void refreshIfNeeded() {

        LocalDate today = LocalDate.now(
                ZoneId.of("Asia/Seoul")
        );

        refreshSource("youth", "ai_policy.sync_policies", today);

        refreshSource("lh", "ai_policy.sync_lh_policies", today);
    }

    private void refreshSource(
            String sourceCode,
            String moduleName,
            LocalDate syncDate
    ) {

        int inserted = jdbcTemplate.update("""
                INSERT INTO public.policy_sync_runs (
                    source_code, sync_date, status
                )
                VALUES (?, ?, 'RUNNING')
                ON CONFLICT (source_code, sync_date)
                DO NOTHING
                """,
                sourceCode,
                syncDate
        );

        if (inserted == 0) {
            return;
        }

        try {
            executor.submit(() ->
                    executePython(sourceCode, moduleName, syncDate)
            );
        } catch (RejectedExecutionException e) {
            markFailed(sourceCode, syncDate);
        }
    }

    private void executePython(
            String sourceCode,
            String moduleName,
            LocalDate syncDate
    ) {

        Process process = null;

        try {
            process = new ProcessBuilder(
                    "python",
                    "-m",
                    moduleName,
                    syncDate.toString()
            )
                    .directory(projectRoot.toFile())
                    .inheritIO()
                    .start();

            boolean completed = process.waitFor(
                    30, TimeUnit.MINUTES
            );

            if (!completed) {
                process.destroyForcibly();
            }

        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();

        } catch (Exception e) {
            System.err.println(
                    sourceCode + " sync process failed: "
                    + e.getClass().getSimpleName()
            );

        } finally {
            if (process != null && process.isAlive()) {
                process.destroyForcibly();
            }

            markFailed(sourceCode, syncDate);
        }
    }

    private void markFailed(
            String sourceCode,
            LocalDate syncDate
    ) {

        jdbcTemplate.update("""
                UPDATE public.policy_sync_runs
                SET status = 'FAILED',
                    finished_at = CURRENT_TIMESTAMP
                WHERE source_code = ?
                  AND sync_date = ?
                  AND status = 'RUNNING'
                """,
                sourceCode,
                syncDate
        );
    }

    @PreDestroy
    public void shutdown() {
        executor.shutdownNow();
    }
}