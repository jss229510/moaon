package com.housing.global.auth;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

import com.google.api.client.googleapis.auth.oauth2.GoogleIdTokenVerifier;
import com.google.api.client.googleapis.auth.oauth2.GooglePublicKeysManager;
import com.google.api.client.json.gson.GsonFactory;
import io.jsonwebtoken.Jwts;
import java.security.KeyPairGenerator;
import java.time.Instant;
import java.util.Date;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

class GoogleTokenVerifierTest {
    @Test
    void emptyConfigurationFailsClosed() throws Exception {
        GoogleTokenVerifier verifier = new GoogleTokenVerifier("");
        var error = assertThrows(ResponseStatusException.class, () -> verifier.verify("invalid"));
        assertEquals(HttpStatus.SERVICE_UNAVAILABLE, error.getStatusCode());
    }

    @Test
    void malformedCredentialNeverAuthenticates() throws Exception {
        GoogleTokenVerifier verifier = new GoogleTokenVerifier("example.apps.googleusercontent.com");
        var error = assertThrows(ResponseStatusException.class, () -> verifier.verify("not-a-jwt"));
        assertEquals(HttpStatus.UNAUTHORIZED, error.getStatusCode());
    }

    @Test
    void verifiesSignatureIssuerAudienceExpiryAndEmail() throws Exception {
        var keyPair = KeyPairGenerator.getInstance("RSA");
        keyPair.initialize(2048);
        var key = keyPair.generateKeyPair();
        var wrongKey = keyPair.generateKeyPair();
        GooglePublicKeysManager manager = mock(GooglePublicKeysManager.class);
        when(manager.getPublicKeys()).thenReturn(List.of(key.getPublic()));
        when(manager.getJsonFactory()).thenReturn(GsonFactory.getDefaultInstance());
        var google = new GoogleIdTokenVerifier.Builder(manager).setAudience(List.of("client-id"))
                .setAcceptableTimeSkewSeconds(0).build();
        var verifier = new GoogleTokenVerifier(google);
        Instant now = Instant.now();
        java.util.function.BiFunction<String, Instant, String> token = (audience, expiration) -> Jwts.builder()
                .issuer("https://accounts.google.com").subject("google-subject").audience().add(audience).and()
                .issuedAt(Date.from(now)).expiration(Date.from(expiration))
                .claim("email", "user@example.com").claim("email_verified", true)
                .signWith(key.getPrivate(), Jwts.SIG.RS256).compact();
        assertEquals("google-subject", verifier.verify(token.apply("client-id", now.plusSeconds(120))).subject());
        assertThrows(ResponseStatusException.class, () -> verifier.verify(token.apply("other-client", now.plusSeconds(120))));
        assertThrows(ResponseStatusException.class, () -> verifier.verify(token.apply("client-id", now.minusSeconds(120))));
        String forged = Jwts.builder().issuer("https://accounts.google.com").subject("google-subject")
                .audience().add("client-id").and().issuedAt(Date.from(now)).expiration(Date.from(now.plusSeconds(120)))
                .claim("email", "user@example.com").claim("email_verified", true)
                .signWith(wrongKey.getPrivate(), Jwts.SIG.RS256).compact();
        assertThrows(ResponseStatusException.class, () -> verifier.verify(forged));
        String wrongIssuer = Jwts.builder().issuer("https://invalid.example").subject("google-subject")
                .audience().add("client-id").and().issuedAt(Date.from(now)).expiration(Date.from(now.plusSeconds(120)))
                .claim("email", "user@example.com").claim("email_verified", true)
                .signWith(key.getPrivate(), Jwts.SIG.RS256).compact();
        assertThrows(ResponseStatusException.class, () -> verifier.verify(wrongIssuer));
        String unverifiedEmail = Jwts.builder().issuer("https://accounts.google.com").subject("google-subject")
                .audience().add("client-id").and().issuedAt(Date.from(now)).expiration(Date.from(now.plusSeconds(120)))
                .claim("email", "user@example.com").claim("email_verified", false)
                .signWith(key.getPrivate(), Jwts.SIG.RS256).compact();
        assertThrows(ResponseStatusException.class, () -> verifier.verify(unverifiedEmail));
    }
}
