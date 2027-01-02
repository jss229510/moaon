package com.housing.domain.recommendation.controller;

import com.housing.domain.recommendation.service.MaruOpenAiClient;
import java.io.ByteArrayOutputStream;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.Flow;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.http.MediaType;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

/** No Spring context, database, HTTP server, or real coordinator is started. */
class MaruCoordinatorProxyTest {
    private final String conversation = UUID.randomUUID().toString();
    private MaruChatController controller;
    private HttpClient client;
    private HttpResponse<byte[]> response;
    private MockMvc mvc;

    @BeforeEach
    @SuppressWarnings("unchecked")
    void prepare() throws Exception {
        controller = new MaruChatController(mock(MaruOpenAiClient.class));
        client = mock(HttpClient.class);
        response = mock(HttpResponse.class);
        ReflectionTestUtils.setField(controller, "coordinatorClient", client);
        ReflectionTestUtils.setField(controller, "coordinatorToken", "s".repeat(32));
        ReflectionTestUtils.setField(controller, "coordinatorPort", 8000);
        when(response.statusCode()).thenReturn(200);
        when(response.body()).thenReturn("{\"revision\":3}".getBytes(StandardCharsets.UTF_8));
        when(client.send(any(HttpRequest.class), any(HttpResponse.BodyHandler.class))).thenReturn(response);
        mvc = MockMvcBuilders.standaloneSetup(controller).build();
    }

    @Test
    void routesWelcomeMessageWithoutWorkplaceOrConversation() throws Exception {
        when(response.body()).thenReturn("{\"agent\":\"policy\"}".getBytes(StandardCharsets.UTF_8));
        mvc.perform(post("/api/my/maru/journey/route").principal(() -> "user-a")
                        .header("Authorization", "Bearer user-token").contentType(MediaType.APPLICATION_JSON)
                        .content("{\"message\":\"  rent support  \"}"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.agent").value("policy"));
        var request = ArgumentCaptor.forClass(HttpRequest.class);
        verify(client).send(request.capture(), any());
        assertEquals("/internal/ai/v1/journey/route", request.getValue().uri().getPath());
        assertEquals("{\"message\":\"rent support\"}", body(request.getValue()));
        assertEquals("user-a", request.getValue().headers().firstValue("X-Authenticated-User").orElseThrow());
    }

    @Test
    void forwardsSameOptionalWorkflowIdFromRoutingToSavedHomeAnalysis() throws Exception {
        UUID workflow = UUID.randomUUID();
        for (String endpoint : new String[]{"/journey/route", "/policies/selected-home"}) {
            String fields = endpoint.endsWith("route") ? "\"message\":\"find homes\"" : "\"selectedId\":\"second\"";
            mvc.perform(post("/api/my/maru" + endpoint).principal(() -> "user-a")
                            .header("Authorization", "Bearer user-token").contentType(MediaType.APPLICATION_JSON)
                            .content("{" + fields + ",\"workflowId\":\"" + workflow + "\"}"))
                    .andExpect(status().isOk());
        }
        var captured = ArgumentCaptor.forClass(HttpRequest.class);
        verify(client, times(2)).send(captured.capture(), any());
        for (var request : captured.getAllValues()) {
            assertTrue(body(request).contains("\"workflow_id\":\"" + workflow + "\""));
        }
    }

    @Test
    void rejectsInvalidOrUnauthenticatedWelcomeRouteBeforeForwarding() throws Exception {
        mvc.perform(post("/api/my/maru/journey/route").header("Authorization", "Bearer user-token")
                        .contentType(MediaType.APPLICATION_JSON).content("{\"message\":\"hello\"}"))
                .andExpect(status().isUnauthorized());
        mvc.perform(post("/api/my/maru/journey/route").principal(() -> "user-a")
                        .header("Authorization", "Bearer user-token").contentType(MediaType.APPLICATION_JSON)
                        .content("{\"message\":\"   \"}"))
                .andExpect(status().isBadRequest());
        verifyNoInteractions(client);
    }

    @Test
    void createsAndRestoresConversationWithAuthenticatedServerHeaders() throws Exception {
        mvc.perform(post("/api/my/maru/conversations").principal(() -> "user-a")
                        .header("Authorization", "Bearer user-token"))
                .andExpect(status().isOk());
        mvc.perform(get("/api/my/maru/conversations/" + conversation).principal(() -> "user-a")
                        .header("Authorization", "Bearer user-token"))
                .andExpect(status().isOk()).andExpect(content().json("{\"revision\":3}"));
        var requests = ArgumentCaptor.forClass(HttpRequest.class);
        verify(client, times(2)).send(requests.capture(), any());
        var create = requests.getAllValues().get(0);
        var restore = requests.getAllValues().get(1);
        assertEquals("POST", create.method());
        assertEquals("{}", body(create));
        assertEquals("/internal/ai/v1/conversations", create.uri().getPath());
        assertEquals("GET", restore.method());
        assertEquals("/internal/ai/v1/conversations/" + conversation, restore.uri().getPath());
        assertTrue(restore.bodyPublisher().isEmpty());
        for (var request : requests.getAllValues()) {
            assertEquals("127.0.0.1", request.uri().getHost());
            assertEquals("Bearer " + "s".repeat(32), request.headers().firstValue("Authorization").orElseThrow());
            assertEquals("user-a", request.headers().firstValue("X-Authenticated-User").orElseThrow());
            assertEquals("Bearer user-token", request.headers().firstValue("X-User-Authorization").orElseThrow());
        }
    }

    @Test
    void forwardsOnlySavedHomeIdAndAuthenticatedOwner() throws Exception {
        mvc.perform(post("/api/my/maru/policies/selected-home")
                        .principal(() -> "user-a").header("Authorization", "Bearer user-token")
                        .contentType(MediaType.APPLICATION_JSON).content("{\"selectedId\":\"sewon\"}"))
                .andExpect(status().isOk());
        var captured = ArgumentCaptor.forClass(HttpRequest.class);
        verify(client).send(captured.capture(), any());
        assertEquals("/internal/ai/v1/policies/selected-home", captured.getValue().uri().getPath());
        assertEquals("{\"selected_id\":\"sewon\"}", body(captured.getValue()));
        assertEquals("user-a", captured.getValue().headers().firstValue("X-Authenticated-User").orElseThrow());
    }

    @Test
    void forwardsJourneySelectionWithSearchReferenceAndOwner() throws Exception {
        var offerId = UUID.randomUUID();
        var requestId = UUID.randomUUID();
        mvc.perform(post("/api/my/maru/conversations/" + conversation + "/journey")
                        .principal(() -> "user-a").header("Authorization", "Bearer user-token")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"selectedId":"second","requestId":"%s","offerRequestId":"%s","expectedRevision":1}
                                """.formatted(requestId, offerId)))
                .andExpect(status().isOk());
        var captured = ArgumentCaptor.forClass(HttpRequest.class);
        verify(client).send(captured.capture(), any());
        assertEquals("/internal/ai/v1/conversations/" + conversation + "/turns", captured.getValue().uri().getPath());
        var payload = new tools.jackson.databind.ObjectMapper().readTree(body(captured.getValue()));
        assertEquals(offerId.toString(), payload.at("/journey/offer_request_id").asString());
        assertEquals("second", payload.at("/journey/selected_id").asString());
        assertEquals("user-a", captured.getValue().headers().firstValue("X-Authenticated-User").orElseThrow());
    }

    @Test
    void forwardsCurrentWorkplaceAndRevisionWithoutChangingCoordinates() throws Exception {
        mvc.perform(post("/api/my/maru/conversations/" + conversation + "/turns")
                        .principal(() -> "user-a").header("Authorization", "Bearer user-token")
                        .contentType(MediaType.APPLICATION_JSON).content(turn("35.17")))
                .andExpect(status().isOk());
        var request = ArgumentCaptor.forClass(HttpRequest.class);
        verify(client).send(request.capture(), any());
        String json = body(request.getValue());
        assertTrue(json.contains("\"expected_revision\":3"));
        assertTrue(json.contains("\"workplaceSelection\""));
        assertTrue(json.contains("\"workplaceLatitude\":35.17"));
        assertTrue(json.contains("\"workplaceLongitude\":129.13"));
        assertFalse(json.contains("userId"));
    }

    @Test
    void rejectsAnonymousAndMisconfiguredRequestsWithoutCallingUpstream() throws Exception {
        mvc.perform(post("/api/my/maru/conversations").header("Authorization", "Bearer user-token"))
                .andExpect(status().isUnauthorized());
        ReflectionTestUtils.setField(controller, "coordinatorToken", "");
        mvc.perform(get("/api/my/maru/conversations/" + conversation).principal(() -> "user-a")
                        .header("Authorization", "Bearer user-token"))
                .andExpect(status().isServiceUnavailable());
        verifyNoInteractions(client);
    }

    @Test
    void rejectsOutOfRangeCoordinatesAndInvalidConversationIds() throws Exception {
        mvc.perform(post("/api/my/maru/conversations/" + conversation + "/turns")
                        .principal(() -> "user-a").header("Authorization", "Bearer user-token")
                        .contentType(MediaType.APPLICATION_JSON).content(turn("91")))
                .andExpect(status().isBadRequest());
        mvc.perform(get("/api/my/maru/conversations/not-a-uuid").principal(() -> "user-a")
                        .header("Authorization", "Bearer user-token"))
                .andExpect(status().isBadRequest());
        verifyNoInteractions(client);
    }

    @Test
    void preservesConflictAndUnavailableResponses() throws Exception {
        when(response.statusCode()).thenReturn(409, 503);
        when(response.body()).thenReturn("{\"error_code\":\"REVISION_CONFLICT\"}".getBytes(StandardCharsets.UTF_8));
        for (int expected : new int[] {409, 503}) {
            mvc.perform(get("/api/my/maru/conversations/" + conversation).principal(() -> "user-a")
                            .header("Authorization", "Bearer user-token"))
                    .andExpect(status().is(expected)).andExpect(jsonPath("$.error_code").value("REVISION_CONFLICT"));
        }
    }

    @Test
    void forwardsConfirmationAndRejectsUnknownDecision() throws Exception {
        String path = "/api/my/maru/conversations/" + conversation + "/turns";
        String valid = turn("35.17").stripTrailing();
        valid = valid.substring(0, valid.length() - 1) + ",\"conditionDecision\":\"confirm\"}";
        mvc.perform(post(path).principal(() -> "user-a").header("Authorization", "Bearer user-token")
                        .contentType(MediaType.APPLICATION_JSON).content(valid))
                .andExpect(status().isOk());
        var request = ArgumentCaptor.forClass(HttpRequest.class);
        verify(client).send(request.capture(), any());
        assertTrue(body(request.getValue()).contains("\"condition_decision\":\"confirm\""));
        mvc.perform(post(path).principal(() -> "user-a").header("Authorization", "Bearer user-token")
                        .contentType(MediaType.APPLICATION_JSON).content(valid.replace("confirm", "approve-all")))
                .andExpect(status().isBadRequest());
        verifyNoMoreInteractions(client);
    }

    @Test
    void forwardsPolicyQuestionWithServerCredentialsAndRagDeadline() throws Exception {
        mvc.perform(post("/api/my/maru/policies/questions").principal(() -> "user-a")
                        .header("Authorization", "Bearer user-token").contentType(MediaType.APPLICATION_JSON)
                        .content("{\"panId\":\"123\",\"question\":\"Required documents?\"}"))
                .andExpect(status().isOk());
        var request = ArgumentCaptor.forClass(HttpRequest.class);
        verify(client).send(request.capture(), any());
        var forwarded = request.getValue();
        assertEquals("/internal/ai/v1/policies/questions", forwarded.uri().getPath());
        assertEquals("Bearer " + "s".repeat(32), forwarded.headers().firstValue("Authorization").orElseThrow());
        assertEquals("Bearer user-token", forwarded.headers().firstValue("X-User-Authorization").orElseThrow());
        assertEquals("user-a", forwarded.headers().firstValue("X-Authenticated-User").orElseThrow());
        assertEquals(310, forwarded.timeout().orElseThrow().toSeconds());
        assertEquals(HttpClient.Version.HTTP_1_1, forwarded.version().orElseThrow());
        var payload = new tools.jackson.databind.ObjectMapper().readTree(body(forwarded));
        assertEquals("123", payload.path("pan_id").stringValue());
        assertEquals("Required documents?", payload.path("question").stringValue());
        assertFalse(payload.has("es_password"));
    }

    @Test
    void rejectsInvalidPolicyQuestionBeforeCallingCoordinator() throws Exception {
        for (String body : new String[] {
                "{\"panId\":\"../123\",\"question\":\"Required documents?\"}",
                "{\"panId\":\"123\",\"question\":\" \"}",
                "{\"panId\":\"123\",\"question\":\"" + "x".repeat(501) + "\"}"}) {
            mvc.perform(post("/api/my/maru/policies/questions").principal(() -> "user-a")
                            .header("Authorization", "Bearer user-token").contentType(MediaType.APPLICATION_JSON)
                            .content(body))
                    .andExpect(status().isBadRequest());
        }
        verifyNoInteractions(client);
    }

    @Test
    void rejectsPolicyQuestionWithoutAuthenticatedPrincipal() throws Exception {
        mvc.perform(post("/api/my/maru/policies/questions")
                        .header("Authorization", "Bearer user-token").contentType(MediaType.APPLICATION_JSON)
                        .content("{\"panId\":\"123\",\"question\":\"Required documents?\"}"))
                .andExpect(status().isUnauthorized());
        verifyNoInteractions(client);
    }

    @Test
    void preservesPolicyRagFailureResponse() throws Exception {
        when(response.statusCode()).thenReturn(504);
        when(response.body()).thenReturn("{\"error_code\":\"AGENT_TIMEOUT\",\"retryable\":true}"
                .getBytes(StandardCharsets.UTF_8));
        mvc.perform(post("/api/my/maru/policies/questions").principal(() -> "user-a")
                        .header("Authorization", "Bearer user-token").contentType(MediaType.APPLICATION_JSON)
                        .content("{\"panId\":\"123\",\"question\":\"Required documents?\"}"))
                .andExpect(status().isGatewayTimeout()).andExpect(jsonPath("$.error_code").value("AGENT_TIMEOUT"));
    }

    private String turn(String latitude) {
        return """
                {"requestId":"%s","expectedRevision":3,"message":"동네 추천",
                 "workplaceSelection":{"workplaceName":"선택 근무지","workplaceLatitude":%s,
                   "workplaceLongitude":129.13,"searchAreaCode":"ALL"}}
                """.formatted(UUID.randomUUID(), latitude);
    }

    private static String body(HttpRequest request) throws Exception {
        var result = new CompletableFuture<String>();
        request.bodyPublisher().orElseThrow().subscribe(new Flow.Subscriber<ByteBuffer>() {
            private final ByteArrayOutputStream bytes = new ByteArrayOutputStream();
            public void onSubscribe(Flow.Subscription subscription) { subscription.request(Long.MAX_VALUE); }
            public void onNext(ByteBuffer item) {
                byte[] chunk = new byte[item.remaining()];
                item.get(chunk);
                bytes.writeBytes(chunk);
            }
            public void onError(Throwable failure) { result.completeExceptionally(failure); }
            public void onComplete() { result.complete(bytes.toString(StandardCharsets.UTF_8)); }
        });
        return result.get(1, TimeUnit.SECONDS);
    }
}
