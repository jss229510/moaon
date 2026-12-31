package com.housing.global.auth;

import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.*;
import static org.springframework.test.web.client.response.MockRestResponseCreators.*;

import java.util.Map;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.test.web.client.MockRestServiceServer;
import org.springframework.web.client.RestClient;
import org.springframework.web.server.ResponseStatusException;

class NaverOAuthClientTest {
    private MockRestServiceServer server;
    private NaverOAuthClient client;

    @BeforeEach
    void prepare() {
        var builder = RestClient.builder();
        server = MockRestServiceServer.bindTo(builder).build();
        client = new NaverOAuthClient("fake-client", "fake-secret", builder);
    }

    @Test
    void exchangesCodeAndReadsProfile() {
        server.expect(requestTo(NaverOAuthClient.TOKEN_URL)).andExpect(method(HttpMethod.POST))
                .andExpect(content().formDataContains(Map.of("grant_type", "authorization_code", "client_id", "fake-client",
                        "client_secret", "fake-secret", "code", "a+b/c", "state", "state")))
                .andRespond(json("{\"access_token\":\"token\"}"));
        server.expect(requestTo(NaverOAuthClient.PROFILE_URL)).andExpect(header("Authorization", "Bearer token"))
                .andRespond(json("{\"resultcode\":\"00\",\"response\":{\"id\":\"subject\",\"email\":\"user@example.com\",\"nickname\":\"별명\"}}"));
        assertEquals(new SocialIdentity(SocialProvider.NAVER, "subject", "user@example.com", "별명"), client.authenticate("a+b/c", "state"));
        server.verify();
    }

    @Test
    void errorInsideOkResponseIsRejectedWithoutProfileCall() {
        server.expect(requestTo(NaverOAuthClient.TOKEN_URL)).andRespond(json("{\"error\":\"invalid_request\"}"));
        assertStatus(HttpStatus.UNAUTHORIZED);
        server.verify();
    }

    @Test
    void failedProfileIsRejected() {
        respondToken();
        server.expect(requestTo(NaverOAuthClient.PROFILE_URL)).andRespond(json("{\"resultcode\":\"024\"}"));
        assertStatus(HttpStatus.UNAUTHORIZED);
    }

    @Test
    void missingEmailAsksForConsent() {
        respondToken();
        server.expect(requestTo(NaverOAuthClient.PROFILE_URL)).andRespond(json("{\"resultcode\":\"00\",\"response\":{\"id\":\"subject\"}}"));
        assertStatus(HttpStatus.valueOf(422));
    }

    @Test
    void naverOutageIsServiceUnavailable() {
        server.expect(requestTo(NaverOAuthClient.TOKEN_URL)).andRespond(withServerError());
        assertStatus(HttpStatus.SERVICE_UNAVAILABLE);
    }

    @Test
    void missingSecretFailsBeforeNetworkCall() {
        client = new NaverOAuthClient("fake-client", "", RestClient.builder());
        assertStatus(HttpStatus.SERVICE_UNAVAILABLE);
    }

    private void respondToken() {
        server.expect(requestTo(NaverOAuthClient.TOKEN_URL)).andRespond(json("{\"access_token\":\"token\"}"));
    }

    private void assertStatus(HttpStatus status) {
        assertEquals(status, assertThrows(ResponseStatusException.class, () -> client.authenticate("code", "state")).getStatusCode());
    }

    private static org.springframework.test.web.client.ResponseCreator json(String body) {
        return withSuccess(body, MediaType.APPLICATION_JSON);
    }
}
