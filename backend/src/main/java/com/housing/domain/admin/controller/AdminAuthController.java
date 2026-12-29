/** 관리자 인증 HTTP 요청을 처리합니다. */
package com.housing.domain.admin.controller;

import com.housing.domain.admin.service.AdminAuthService;
import com.fasterxml.jackson.annotation.JsonAlias;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

@RestController
@RequestMapping("/api/admin")
@RequiredArgsConstructor
public class AdminAuthController {
    private final AdminAuthService adminAuth;

    @PostMapping("/login")
    public AdminAuthService.AdminSession login(@Valid @RequestBody LoginRequest request,
                                               HttpServletRequest httpRequest) {
        return adminAuth.login(request.loginId(), request.password(), httpRequest.getRemoteAddr());
    }

    @GetMapping("/me")
    public void me(@RequestHeader(value = "Authorization", required = false) String authorization) {
        if (authorization == null || !authorization.startsWith("Bearer ")) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "관리자 토큰이 필요합니다.");
        }
        adminAuth.requireAdmin(authorization.substring(7));
    }

    @PostMapping("/logout")
    public ResponseEntity<Void> logout(@RequestHeader(value = "Authorization", required = false) String authorization) {
        if (authorization == null || !authorization.startsWith("Bearer ")) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "관리자 토큰이 필요합니다.");
        }
        adminAuth.logout(authorization.substring(7));
        return ResponseEntity.noContent().build();
    }

    public record LoginRequest(@JsonAlias("email") @NotBlank @Size(max = 255) String loginId,
                               @NotBlank String password) {}
}
