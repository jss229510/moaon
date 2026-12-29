/** 관리자 인증 비즈니스 로직을 처리합니다. */
package com.housing.domain.admin.service;

import com.housing.domain.admin.entity.AdminAccountEntity;
import com.housing.domain.admin.repository.AdminAccountRepository;
import com.housing.global.auth.JwtTokenService;
import java.time.Duration;
import java.time.Instant;
import java.util.Locale;
import java.util.concurrent.ConcurrentHashMap;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

@Service
@RequiredArgsConstructor
public class AdminAuthService {
    private static final Duration WINDOW = Duration.ofMinutes(15);
    private static final int MAX_FAILURES = 5;
    private final AdminAccountRepository adminAccounts;
    private final PasswordEncoder passwordEncoder;
    private final JwtTokenService tokens;
    private final ConcurrentHashMap<String, Attempts> failures = new ConcurrentHashMap<>();

    public AdminSession login(String loginId, String password, String remoteAddress) {
        String client = remoteAddress == null ? "unknown" : remoteAddress;
        Attempts attempts = failures.get(client);
        if (attempts != null && Instant.now().isBefore(attempts.until()) && attempts.count() >= MAX_FAILURES) {
            throw new ResponseStatusException(HttpStatus.TOO_MANY_REQUESTS, "잠시 후 다시 시도해 주세요.");
        }
        String normalized = loginId.trim().toLowerCase(Locale.ROOT);
        AdminAccountEntity admin = adminAccounts.findByLoginIdIgnoreCase(normalized).orElse(null);
        if (admin == null || !admin.isEnabled() || !passwordEncoder.matches(password, admin.getPasswordHash())) {
            failures.compute(client, (key, current) -> current == null || Instant.now().isAfter(current.until())
                    ? new Attempts(1, Instant.now().plus(WINDOW)) : new Attempts(current.count() + 1, current.until()));
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "아이디 또는 비밀번호가 올바르지 않습니다.");
        }
        failures.remove(client);
        return new AdminSession(admin.getLoginId(), tokens.issue(admin.getId().toString(), "ADMIN"));
    }

    public String requireAdmin(String token) {
        String id = tokens.requireSubject(token, "ADMIN");
        if (!"1".equals(id) || adminAccounts.findById((short) 1).filter(AdminAccountEntity::isEnabled).isEmpty()) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "사용할 수 없는 관리자 계정입니다.");
        }
        return id;
    }

    public void logout(String token) {
        requireAdmin(token);
        tokens.revoke(token, "ADMIN");
    }

    public record AdminSession(String loginId, String token) {}
    private record Attempts(int count, Instant until) {}
}
