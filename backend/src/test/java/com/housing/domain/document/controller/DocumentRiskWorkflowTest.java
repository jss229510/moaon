package com.housing.domain.document.controller;

import com.housing.domain.document.service.DocumentDraftService;
import com.housing.domain.document.dto.DocumentClassificationDto;
import com.housing.domain.document.enums.DocumentType;
import com.housing.domain.document.service.DocumentFileService;
import com.housing.domain.user.entity.UserEntity;
import com.housing.domain.user.repository.UserRepository;
import com.housing.global.auth.LocalAuthService;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.ResponseEntity;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.when;

/** 작업 스레드에서 별도 커밋하므로 폐기하는 테스트 DB에서만 실행한다. */
@EnabledIfEnvironmentVariable(named="MOAON_DISPOSABLE_DB", matches="1")
@SpringBootTest(properties="app.document.warmup-enabled=false")
class DocumentRiskWorkflowTest {
    @Autowired UserRepository users;
    @Autowired PasswordEncoder encoder;
    @Autowired DocumentFileService files;
    @Autowired LocalAuthService auth;
    @Autowired DocumentRiskController controller;
    @Autowired ObjectMapper mapper;
    @MockitoBean DocumentRiskClient client;

    @Test
    void persistsAfterTheBrowserStopsPolling() throws Exception {
        String owner = "test-"+UUID.randomUUID().toString().substring(0,12);
        users.saveAndFlush(UserEntity.builder().loginId(owner).email(owner+"@example.invalid")
                .password(encoder.encode("test-only")).nickname("Test").build());
        String token = "Bearer "+auth.login(owner,"test-only").token();
        var classification = new DocumentClassificationDto(DocumentType.LEASE_CONTRACT,"주택임대차계약서",
                java.util.List.of("보증금","차임"),false,null);
        var values = Map.of("monthlyRentWon","0");
        var file = files.archive(owner,new DocumentDraftService.Draft("draft",0,"2",classification,
                values,"%PDF-1.7 masked".getBytes()),new DocumentDraftService.Confirmation("draft",0,true,values,null));
        String id = file.getStoredFileName();
        var request = UUID.randomUUID();
        var job = UUID.randomUUID();
        var accepted = mapper.createObjectNode().put("job_id",job.toString()).put("status","PROCESSING");
        when(client.forward(owner,token,id,request,true,null)).thenReturn(ResponseEntity.accepted().body(accepted));
        var release = new CountDownLatch(1);
        when(client.forward(owner,token,id,job,false,null)).thenAnswer(call -> {
            if (!release.await(5,TimeUnit.SECONDS)) throw new IllegalStateException();
            var reply = mapper.createObjectNode().put("status","COMPLETED");
            var result = reply.putObject("result").put("summary","특약 확인 필요").put("partial",false);
            result.putArray("checks").add("특약란 확인");
            result.putArray("findings");
            return ResponseEntity.ok(reply);
        });
        var ticket = controller.submit(token,id,request,null).getBody();
        assertEquals("PROCESSING",ticket.path("status").asString());
        release.countDown();
        // 브라우저의 GET 호출 없이 완료돼야 한다.
        long until = System.nanoTime()+TimeUnit.SECONDS.toNanos(6);
        while (!files.details(files.requireUpload(owner,id)).path("fullRiskStored").asBoolean(false)
                && System.nanoTime() < until) Thread.sleep(50);
        JsonNode report = files.analysisResult(owner,id,"risk");
        assertEquals("0원",report.path("monthlyRent").asString());
        assertTrue(report.path("monthlyTotal").isNull());
        assertEquals("COMPLETED",controller.status(token,id,job).getBody().path("status").asString());
    }
}
