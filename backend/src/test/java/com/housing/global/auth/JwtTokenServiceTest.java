/** JWT 토큰 서비스 동작을 검증합니다. */
package com.housing.global.auth;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

import java.security.SecureRandom;
import java.util.Base64;
import org.junit.jupiter.api.Test;
import org.springframework.web.server.ResponseStatusException;

class JwtTokenServiceTest {
    private final JwtTokenService tokens = new JwtTokenService(randomSecret());

    @Test
    void userTokenCannotAccessAdminScope() {
        String token = tokens.issue("member-1", "USER");
        assertEquals("member-1", tokens.requireSubject(token, "USER"));
        assertThrows(ResponseStatusException.class, () -> tokens.requireSubject(token, "ADMIN"));
    }

    @Test
    void tamperedTokenIsRejected() {
        String token = tokens.issue("1", "ADMIN");
        int signatureStart = token.lastIndexOf('.') + 1;
        char first = token.charAt(signatureStart);
        String tampered = token.substring(0, signatureStart) + (first == 'A' ? 'B' : 'A')
                + token.substring(signatureStart + 1);
        assertThrows(ResponseStatusException.class, () -> tokens.requireSubject(tampered, "ADMIN"));
    }

    @Test
    void revokedTokenIsRejected() {
        String token = tokens.issue("1", "ADMIN");
        tokens.revoke(token, "ADMIN");
        assertThrows(ResponseStatusException.class, () -> tokens.requireSubject(token, "ADMIN"));
    }

    private static String randomSecret() {
        byte[] bytes = new byte[32];
        new SecureRandom().nextBytes(bytes);
        return Base64.getEncoder().encodeToString(bytes);
    }
}
