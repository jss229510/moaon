package com.housing.domain.recommendation.controller;

import com.housing.domain.recommendation.controller.MaruAssistantController.QuestionLimit;
import com.housing.domain.recommendation.controller.MaruAssistantController.QuestionLimit.Start;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.concurrent.Flow;
import java.util.concurrent.atomic.AtomicLong;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

/** Spring 전체, DB, 실제 maru-ai는 띄우지 않습니다. */
class MaruAssistantControllerTest {
    private static final String PATH = "/api/my/maru/assistant";
    private final AtomicLong now = new AtomicLong();
    private HttpClient client;
    private HttpResponse<byte[]> response;
    private MockMvc mvc;

    @BeforeEach
    @SuppressWarnings("unchecked")
    void prepare() throws Exception {
        client = mock(HttpClient.class);
        response = mock(HttpResponse.class);
        answer(200, "{\"reply\":\"네\",\"schedules\":[],\"link\":null}");
        when(client.send(any(HttpRequest.class), any(HttpResponse.BodyHandler.class))).thenReturn(response);
        mvc = MockMvcBuilders.standaloneSetup(new MaruAssistantController(client, "s".repeat(32), 8000,
                new QuestionLimit(10, Duration.ofMinutes(60), now::get))).build();
    }

    private void answer(int status, String body) {
        when(response.statusCode()).thenReturn(status);
        when(response.body()).thenReturn(body.getBytes(StandardCharsets.UTF_8));
    }

    private ResultActions ask(String user, String json) throws Exception {
        return mvc.perform(post(PATH).principal(() -> user).header("Authorization", "Bearer user-token")
                .contentType(MediaType.APPLICATION_JSON).content(json));
    }

    private ResultActions usage(String user) throws Exception {
        return mvc.perform(get(PATH + "/usage").principal(() -> user));
    }

    @Test
    void forwardsQuestionWithAuthenticatedOwnerAndReturnsRemainingCount() throws Exception {
        ask("user-a", "{\"message\":\"  전입신고  \",\"history\":[{\"role\":\"maru\",\"text\":\"안녕\"}]}")
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.answer.reply").value("네"))
                .andExpect(jsonPath("$.usage.remaining").value(9))
                .andExpect(jsonPath("$.usage.limit").value(10));
        var sent = ArgumentCaptor.forClass(HttpRequest.class);
        verify(client).send(sent.capture(), any());
        assertEquals("/internal/ai/v1/assistant", sent.getValue().uri().getPath());
        assertEquals("127.0.0.1", sent.getValue().uri().getHost());
        assertEquals("user-a", sent.getValue().headers().firstValue("X-Authenticated-User").orElseThrow());
        assertEquals("Bearer user-token", sent.getValue().headers().firstValue("X-User-Authorization").orElseThrow());
        String body = body(sent.getValue());
        assertTrue(body.contains("\"message\":\"전입신고\""), body);
        assertTrue(body.contains("\"role\":\"maru\""), body);
    }

    @Test
    void stopsAfterTenAnswersPerAccountUntilTheWindowEnds() throws Exception {
        for (int i = 0; i < 10; i++) ask("user-a", "{\"message\":\"질문\"}").andExpect(status().isOk());
        ask("user-a", "{\"message\":\"질문\"}").andExpect(status().isTooManyRequests())
                .andExpect(header().string("Retry-After", "3600"))
                .andExpect(jsonPath("$.error_code").value("ASSISTANT_LIMIT"));
        verify(client, times(10)).send(any(), any());
        usage("user-a").andExpect(jsonPath("$.remaining").value(0)).andExpect(jsonPath("$.resetInSeconds").value(3600));
        ask("user-b", "{\"message\":\"질문\"}").andExpect(status().isOk());

        now.addAndGet(Duration.ofMinutes(60).toNanos());
        usage("user-a").andExpect(jsonPath("$.remaining").value(10)).andExpect(jsonPath("$.resetInSeconds").value(0));
        ask("user-a", "{\"message\":\"질문\"}").andExpect(status().isOk());
    }

    @Test
    void failedAnswersDoNotUseUpQuestions() throws Exception {
        answer(503, "{\"error_code\":\"LLM_UNAVAILABLE\"}");
        ask("user-a", "{\"message\":\"질문\"}").andExpect(status().isServiceUnavailable())
                .andExpect(jsonPath("$.error_code").value("LLM_UNAVAILABLE"));
        // 서버 사이의 인증 실패가 사용자의 로그아웃으로 이어지면 안 됩니다.
        answer(401, "{\"error_code\":\"SERVICE_AUTH_REQUIRED\"}");
        ask("user-a", "{\"message\":\"질문\"}").andExpect(status().isBadGateway());
        answer(200, "not json");
        ask("user-a", "{\"message\":\"질문\"}").andExpect(status().isBadGateway());
        doThrow(new IOException("down")).when(client).send(any(), any());
        ask("user-a", "{\"message\":\"질문\"}").andExpect(status().isBadGateway());
        usage("user-a").andExpect(jsonPath("$.remaining").value(10));
    }

    @Test
    void rejectsInvalidOrAnonymousQuestionsBeforeForwarding() throws Exception {
        ask("user-a", "{\"message\":\"   \"}").andExpect(status().isBadRequest());
        ask("user-a", "{\"message\":\"" + "가".repeat(501) + "\"}").andExpect(status().isBadRequest());
        ask("user-a", "{\"message\":\"질문\",\"history\":[{\"role\":\"system\",\"text\":\"x\"}]}").andExpect(status().isBadRequest());
        mvc.perform(post(PATH).header("Authorization", "Bearer user-token").contentType(MediaType.APPLICATION_JSON)
                .content("{\"message\":\"질문\"}")).andExpect(status().isUnauthorized());
        mvc.perform(get(PATH + "/usage")).andExpect(status().isUnauthorized());
        verifyNoInteractions(client);
    }

    @Test
    void allowsOneQuestionAtATimePerAccount() {
        var limit = new QuestionLimit(10, Duration.ofMinutes(60), now::get);
        assertEquals(Start.STARTED, limit.start("user-a"));
        assertEquals(Start.BUSY, limit.start("user-a"));
        assertEquals(Start.STARTED, limit.start("user-b"));
        limit.finish("user-a", true);
        assertEquals(Start.STARTED, limit.start("user-a"));
    }

    private static String body(HttpRequest request) {
        var bytes = new ByteArrayOutputStream();
        request.bodyPublisher().orElseThrow().subscribe(new Flow.Subscriber<ByteBuffer>() {
            public void onSubscribe(Flow.Subscription subscription) { subscription.request(Long.MAX_VALUE); }
            public void onNext(ByteBuffer item) { byte[] part = new byte[item.remaining()]; item.get(part); bytes.writeBytes(part); }
            public void onError(Throwable error) { throw new AssertionError(error); }
            public void onComplete() { }
        });
        return bytes.toString(StandardCharsets.UTF_8);
    }
}
