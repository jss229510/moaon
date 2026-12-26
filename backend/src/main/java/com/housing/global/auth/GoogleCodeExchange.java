package com.housing.global.auth;

import com.google.api.client.googleapis.auth.oauth2.GoogleAuthorizationCodeTokenRequest;
import com.google.api.client.googleapis.javanet.GoogleNetHttpTransport;
import com.google.api.client.http.HttpTransport;
import com.google.api.client.json.gson.GsonFactory;
import java.io.IOException;
import java.security.GeneralSecurityException;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ResponseStatusException;

@Component
public class GoogleCodeExchange {
    private final String clientId;
    private final String clientSecret;
    private final String origin;
    private final HttpTransport transport;

    @Autowired
    public GoogleCodeExchange(@Value("${app.google.client-id:}") String clientId,
                              @Value("${app.google.client-secret:}") String clientSecret,
                              @Value("${app.google.frontend-origin:http://localhost:5173}") String origin)
            throws GeneralSecurityException, IOException {
        this(clientId, clientSecret, origin, GoogleNetHttpTransport.newTrustedTransport());
    }

    GoogleCodeExchange(String clientId, String clientSecret, String origin, HttpTransport transport) {
        this.clientId = clientId;
        this.clientSecret = clientSecret;
        this.origin = origin;
        this.transport = transport;
    }

    public String exchange(String code) {
        if (clientId.isBlank() || clientSecret.isBlank()) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "Google 로그인이 설정되지 않았습니다.");
        }
        try {
            var request = new GoogleAuthorizationCodeTokenRequest(transport, GsonFactory.getDefaultInstance(),
                    clientId, clientSecret, code, origin);
            request.setRequestInitializer(http -> { http.setConnectTimeout(3000); http.setReadTimeout(8000); });
            String idToken = request.execute().getIdToken();
            if (idToken == null || idToken.isBlank() || idToken.length() > 8192) {
                throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Google 인증 정보를 확인할 수 없습니다.");
            }
            return idToken;
        } catch (com.google.api.client.auth.oauth2.TokenResponseException exception) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Google 인증이 만료되었거나 올바르지 않습니다.");
        } catch (IOException exception) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "Google 인증 서비스에 연결할 수 없습니다.");
        }
    }
}
