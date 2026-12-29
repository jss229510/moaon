/** JWT 토큰 비즈니스 로직을 처리합니다. */
package com.housing.global.auth;

import io.jsonwebtoken.Claims;
import io.jsonwebtoken.JwtException;
import io.jsonwebtoken.Jwts;
import io.jsonwebtoken.io.Decoders;
import io.jsonwebtoken.security.Keys;
import java.time.Duration;
import java.time.Instant;
import java.util.Date;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import javax.crypto.SecretKey;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

@Service
public class JwtTokenService {
    private static final Duration TOKEN_TTL = Duration.ofHours(2);
    private final SecretKey signingKey;
    private final ConcurrentHashMap<String, Instant> revoked = new ConcurrentHashMap<>();

    public JwtTokenService(@Value("${jwt.secret}") String encodedSecret) {
        byte[] keyBytes = Decoders.BASE64.decode(encodedSecret);
        if (keyBytes.length < 32) {
            throw new IllegalArgumentException("JWT_SECRET must be a Base64-encoded key of at least 32 bytes.");
        }
        this.signingKey = Keys.hmacShaKeyFor(keyBytes);
    }

    public String issue(String subject, String kind) {
        if (subject == null || subject.isBlank() || !"USER".equals(kind) && !"ADMIN".equals(kind)) {
            throw new IllegalArgumentException("A subject and a supported token kind are required.");
        }
        Instant now = Instant.now();
        return Jwts.builder()
                .id(UUID.randomUUID().toString())
                .subject(subject)
                .claim("kind", kind)
                .issuedAt(Date.from(now))
                .expiration(Date.from(now.plus(TOKEN_TTL)))
                .signWith(signingKey)
                .compact();
    }

    public String requireSubject(String token, String expectedKind) {
        if (token == null || revoked.containsKey(token)) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Invalid or revoked token.");
        }
        try {
            Claims claims = Jwts.parser().verifyWith(signingKey).build().parseSignedClaims(token).getPayload();
            if (!expectedKind.equals(claims.get("kind", String.class)) || claims.getSubject() == null) {
                throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Invalid token scope.");
            }
            return claims.getSubject();
        } catch (JwtException | IllegalArgumentException exception) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Invalid or expired token.");
        }
    }

    public void revoke(String token, String kind) {
        requireSubject(token, kind);
        revoked.entrySet().removeIf(entry -> Instant.now().isAfter(entry.getValue()));
        if (revoked.putIfAbsent(token, Instant.now().plus(TOKEN_TTL)) != null) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Token already revoked.");
        }
    }
}
