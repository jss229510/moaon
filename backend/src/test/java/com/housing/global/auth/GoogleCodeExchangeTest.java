package com.housing.global.auth;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;
import com.google.api.client.http.HttpTransport;
import com.google.api.client.http.LowLevelHttpRequest;
import com.google.api.client.http.LowLevelHttpResponse;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import org.junit.jupiter.api.Test;
import org.springframework.web.server.ResponseStatusException;

class GoogleCodeExchangeTest {
    @Test
    void sendsCodeSecretAndPopupOriginToGoogleTokenEndpoint() {
        class FakeTransport extends HttpTransport {
            String url;
            String body;
            protected LowLevelHttpRequest buildRequest(String method, String target) {
                url = target;
                assertEquals("POST", method);
                return new LowLevelHttpRequest() {
                    public void addHeader(String name, String value) {}
                    public LowLevelHttpResponse execute() throws IOException {
                        var output = new ByteArrayOutputStream();
                        getStreamingContent().writeTo(output);
                        body = output.toString(StandardCharsets.UTF_8);
                        var response = mock(LowLevelHttpResponse.class);
                        when(response.getStatusCode()).thenReturn(200);
                        when(response.getContentType()).thenReturn("application/json");
                        when(response.getContent()).thenReturn(new ByteArrayInputStream("{\"id_token\":\"fake-id-token\"}".getBytes(StandardCharsets.UTF_8)));
                        return response;
                    }
                };
            }
        }
        var transport = new FakeTransport();
        var exchange = new GoogleCodeExchange("fake-client", "fake-secret", "http://localhost:5173", transport);
        assertEquals("fake-id-token", exchange.exchange("fake-code"));
        assertEquals("https://oauth2.googleapis.com/token", transport.url);
        assertTrue(transport.body.contains("code=fake-code"));
        assertTrue(transport.body.contains("client_secret=fake-secret"));
        assertTrue(transport.body.contains("redirect_uri=http%3A%2F%2Flocalhost%3A5173"));
    }

    @Test
    void missingSecretFailsBeforeNetworkCall() {
        HttpTransport transport = mock(HttpTransport.class);
        var exchange = new GoogleCodeExchange("fake-client", "", "http://localhost:5173", transport);
        assertThrows(ResponseStatusException.class, () -> exchange.exchange("code"));
        verifyNoInteractions(transport);
    }
}
