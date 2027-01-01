package com.housing.domain.document.service;

import com.housing.domain.document.dto.DocumentClassificationDto;
import com.housing.domain.document.enums.DocumentType;
import java.io.ByteArrayInputStream;
import java.util.Base64;
import java.util.List;
import java.util.Set;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

import static java.util.concurrent.TimeUnit.SECONDS;
import static org.junit.jupiter.api.Assertions.*;

class DocumentModelWarmupTest {
    private static final DocumentClassificationDto LEASE = DocumentDraftService.classify("임대차계약서 보증금 차임");
    private static final DocumentClassificationDto REGISTER = DocumentDraftService.classify("등기사항전부증명서 갑구 을구");
    private static final DocumentClassificationDto BUILDING = DocumentDraftService.classify("건축물대장 주용도 건축면적");

    @Test
    void onlyVerifiedAnalysisTypesAndMatchingTargetsAreEligible() {
        var types = Set.of(DocumentType.LEASE_CONTRACT, DocumentType.REAL_ESTATE_REGISTER, DocumentType.BUILDING_REGISTER);
        for (var type : DocumentType.values()) {
            var result = new DocumentClassificationDto(type,type.checklistName(),List.copyOf(type.evidenceLabels()),false,null);
            assertEquals(types.contains(type), DocumentModelWarmup.supports(result,null), type.name());
        }
        assertTrue(DocumentModelWarmup.supports(LEASE,"2"));
        assertTrue(DocumentModelWarmup.supports(REGISTER,"registry"));
        assertTrue(DocumentModelWarmup.supports(BUILDING,"building"));
        assertFalse(DocumentModelWarmup.supports(LEASE,"fixedDate"));
        assertFalse(DocumentModelWarmup.supports(REGISTER,"building"));
        assertFalse(DocumentModelWarmup.supports(DocumentDraftService.classify("임대차계약서"),"2"));
    }

    @Test
    void draftAndConfirmationDoNotWaitForWarmupAndConcurrentRequestsShareOneJob() throws Exception {
        var started = new CountDownLatch(1);
        var release = new CountDownLatch(1);
        var calls = new AtomicInteger();
        var clock = new AtomicLong();
        var model = new DocumentModelWarmup(true, () -> {
            calls.incrementAndGet();
            started.countDown();
            try { return release.await(5, SECONDS); }
            catch (InterruptedException e) { Thread.currentThread().interrupt(); return false; }
        }, clock::get);
        var mapper = new ObjectMapper();
        var drafts = new DocumentDraftService(mapper,"unused",model) {
            @Override JsonNode recognize(byte[] bytes, int retry) {
                var result = mapper.createObjectNode();
                result.set("classification", mapper.valueToTree(REGISTER));
                return result.put("pdf", Base64.getEncoder().encodeToString(bytes));
            }
        };
        try {
            assertThrows(ResponseStatusException.class, () ->
                    drafts.read("owner","registry",null,new ByteArrayInputStream(new byte[]{1})));
            var bytes = "%PDF-test".getBytes();
            var wrong = drafts.read("owner","building",null,new ByteArrayInputStream(bytes));
            drafts.cancel("owner",wrong.id());
            assertFalse(model.request(BUILDING,"registry").get());
            assertEquals(0,calls.get());
            var draft = drafts.read("owner","registry",null,new ByteArrayInputStream(bytes));
            assertTrue(started.await(2, SECONDS));
            var pending = model.request(LEASE,"2");
            assertSame(pending,model.request(BUILDING,"building"));
            var retry = drafts.read("owner","registry",draft.id(),new ByteArrayInputStream(bytes));
            assertSame(retry,drafts.confirm("owner",new DocumentDraftService.Confirmation(
                    retry.id(),retry.retryCount(),true,retry.fields(),null),d -> d));
            assertFalse(pending.isDone());
            release.countDown();
            assertTrue(pending.get(2, SECONDS));
            clock.set(SECONDS.toNanos(299));
            assertSame(pending,model.request(REGISTER,"registry"));
            assertEquals(1,calls.get());
            clock.set(SECONDS.toNanos(300));
            assertTrue(model.request(BUILDING,"building").get(2, SECONDS));
            assertEquals(2,calls.get());
        } finally {
            release.countDown();
            drafts.shutdown();
            model.shutdown();
        }
    }

    @Test
    void failuresBackOffAndRetryOnlyOnAnotherEligibleRequest() throws Exception {
        var now = new AtomicLong();
        var attempts = new AtomicInteger();
        var model = new DocumentModelWarmup(true, () -> {
            if (attempts.incrementAndGet() == 1) throw new IllegalStateException();
            return true;
        }, now::get);
        try {
            assertFalse(model.request(LEASE,"2").get(2,SECONDS));
            now.set(SECONDS.toNanos(29));
            assertFalse(model.request(LEASE,"2").get(2,SECONDS));
            assertEquals(1,attempts.get());
            now.set(SECONDS.toNanos(30));
            assertTrue(model.request(REGISTER,"registry").get(2,SECONDS));
            assertEquals(2,attempts.get());
        } finally { model.shutdown(); }
        assertFalse(model.request(LEASE,"2").get());
        var disabled = new DocumentModelWarmup(false, () -> fail("disabled"), now::get);
        try { assertFalse(disabled.request(LEASE,"2").get()); }
        finally { disabled.shutdown(); }
    }

    @Test
    @EnabledIfEnvironmentVariable(named="MOAON_TEST_H200_WARMUP", matches="true")
    void managedWarmupAcceptsNoDocumentData() throws Exception {
        var model = new DocumentModelWarmup(true);
        try { assertTrue(model.request(LEASE,"2").get(280,SECONDS)); }
        finally { model.shutdown(); }
    }
}
