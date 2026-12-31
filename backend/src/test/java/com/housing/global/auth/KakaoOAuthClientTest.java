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
import org.springframework.test.web.client.ResponseCreator;
import org.springframework.web.client.RestClient;
import org.springframework.web.server.ResponseStatusException;

class KakaoOAuthClientTest {
    private static final String ORIGIN = "http://localhost:5173";
    private MockRestServiceServer server;
    private KakaoOAuthClient client;

    @BeforeEach
    void prepare() {
        var builder = RestClient.builder();
        server = MockRestServiceServer.bindTo(builder).build();
        client = new KakaoOAuthClient("fake-client", "fake-secret", ORIGIN, builder);
    }

    @Test
    void exchangesCodeAndReadsVerifiedAccount() {
        server.expect(requestTo(KakaoOAuthClient.TOKEN_URL)).andExpect(method(HttpMethod.POST))
                .andExpect(content().formDataContains(Map.of("grant_type", "authorization_code", "client_id", "fake-client",
                        "client_secret", "fake-secret", "code", "code", "redirect_uri", ORIGIN + "/oauth/callback/kakao")))
                .andRespond(json("{\"access_token\":\"token\"}"));
        respondUser(account(true, true));
        assertEquals(new SocialIdentity(SocialProvider.KAKAO, "1234567890123", "user@example.com", "별명"), client.authenticate("code"));
        server.verify();
    }

    @Test
    void invalidUnverifiedOrMissingEmailIsNeverUsed() {
        for (String body : new String[] {account(false, true), account(true, false), "{\"id\":1,\"kakao_account\":{}}", "{\"id\":1}"}) {
            prepare();
            respondToken();
            respondUser(body);
            assertStatus(HttpStatus.valueOf(422));
        }
    }

    @Test
    void rejectedCodeStopsBeforeProfileCall() {
        server.expect(requestTo(KakaoOAuthClient.TOKEN_URL)).andRespond(withBadRequest()
                .contentType(MediaType.APPLICATION_JSON).body("{\"error\":\"invalid_grant\",\"error_code\":\"KOE320\"}"));
        assertStatus(HttpStatus.UNAUTHORIZED);
        server.verify();
    }

    @Test
    void profileWithoutIdIsRejected() {
        respondToken();
        respondUser("{\"kakao_account\":{}}");
        assertStatus(HttpStatus.UNAUTHORIZED);
    }

    @Test
    void outageIsServiceUnavailable() {
        server.expect(requestTo(KakaoOAuthClient.TOKEN_URL)).andRespond(withServerError());
        assertStatus(HttpStatus.SERVICE_UNAVAILABLE);
    }

    @Test
    void missingSecretFailsBeforeNetworkCall() {
        client = new KakaoOAuthClient("fake-client", "", ORIGIN, RestClient.builder());
        assertStatus(HttpStatus.SERVICE_UNAVAILABLE);
    }

    private static String account(boolean valid, boolean verified) {
        return """
                {"id":1234567890123,"kakao_account":{"email":"user@example.com","is_email_valid":%s,
                 "is_email_verified":%s,"profile":{"nickname":"별명"}}}""".formatted(valid, verified);
    }

    private void respondToken() {
        server.expect(requestTo(KakaoOAuthClient.TOKEN_URL)).andRespond(json("{\"access_token\":\"token\"}"));
    }

    private void respondUser(String body) {
        server.expect(requestTo(KakaoOAuthClient.USER_URL)).andExpect(header("Authorization", "Bearer token")).andRespond(json(body));
    }

    private void assertStatus(HttpStatus status) {
        assertEquals(status, assertThrows(ResponseStatusException.class, () -> client.authenticate("code")).getStatusCode());
    }

    private static ResponseCreator json(String body) {
        return withSuccess(body, MediaType.APPLICATION_JSON);
    }
}
