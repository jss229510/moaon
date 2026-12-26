package com.housing.global.auth;

import com.google.api.client.googleapis.auth.oauth2.GoogleIdToken;
import com.google.api.client.googleapis.auth.oauth2.GoogleIdTokenVerifier;
import com.google.api.client.googleapis.javanet.GoogleNetHttpTransport;
import com.google.api.client.json.gson.GsonFactory;
import java.io.IOException;
import java.security.GeneralSecurityException;
import java.util.Collections;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ResponseStatusException;

/** Google 서명, 발급자, 수신 대상과 만료를 공식 검증기로 확인한다. */
@Component
public class GoogleTokenVerifier {
    private final GoogleIdTokenVerifier verifier;

    @Autowired
    public GoogleTokenVerifier(@Value("${app.google.client-id:}") String clientId) throws GeneralSecurityException, IOException {
        this.verifier = clientId.isBlank() ? null : new GoogleIdTokenVerifier.Builder(
                GoogleNetHttpTransport.newTrustedTransport(), GsonFactory.getDefaultInstance())
                .setAudience(Collections.singletonList(clientId.trim())).build();
    }

    GoogleTokenVerifier(GoogleIdTokenVerifier verifier) {
        this.verifier = verifier;
    }

    public Identity verify(String credential) {
        if (verifier == null) throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "Google 로그인이 설정되지 않았습니다.");
        try {
            GoogleIdToken token = verifier.verify(credential);
            if (token == null) throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Google 인증 정보를 확인할 수 없습니다.");
            GoogleIdToken.Payload payload = token.getPayload();
            String subject = payload.getSubject();
            String email = payload.getEmail();
            if (subject == null || subject.isBlank() || subject.length() > 255 || email == null || email.isBlank()
                    || email.length() > 255 || !Boolean.TRUE.equals(payload.getEmailVerified())) {
                throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Google 계정 정보를 확인할 수 없습니다.");
            }
            Object name = payload.get("name");
            return new Identity(subject, email, name instanceof String ? (String) name : "Google 사용자");
        } catch (GeneralSecurityException | IllegalArgumentException exception) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Google 인증 정보를 확인할 수 없습니다.");
        } catch (IOException exception) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "Google 인증 서비스에 연결할 수 없습니다.");
        }
    }

    public record Identity(String subject, String email, String name) {}
}
