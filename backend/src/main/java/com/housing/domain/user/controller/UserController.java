/** 회원 HTTP 요청을 처리합니다. */
package com.housing.domain.user.controller;

import com.housing.domain.user.dto.EmailVerificationRequests;
import com.housing.domain.user.service.EmailVerificationService;
import com.housing.global.auth.LocalAuthService;
import com.housing.global.auth.KakaoOAuthClient;
import com.housing.global.auth.NaverOAuthClient;
import com.housing.global.auth.GoogleCodeExchange;
import com.housing.global.auth.GoogleTokenVerifier;
import com.housing.global.auth.SocialIdentity;
import com.housing.global.auth.SocialLinkTickets;
import com.housing.global.auth.SocialLoginService;
import jakarta.servlet.http.HttpServletRequest;
import java.util.Map;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Email;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import lombok.RequiredArgsConstructor;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/users")
@RequiredArgsConstructor
public class UserController {

    private final EmailVerificationService emailVerificationService;
    private final LocalAuthService localAuthService;
    private final SocialLoginService socialLoginService;
    private final GoogleCodeExchange googleCodeExchange;
    private final GoogleTokenVerifier googleTokenVerifier;
    private final NaverOAuthClient naverOAuthClient;
    private final KakaoOAuthClient kakaoOAuthClient;
    private final SocialLinkTickets socialLinkTickets;

    @Value("${app.google.frontend-origin:http://localhost:5173}")
    private String googleFrontendOrigin;

    @PostMapping("/email-verifications")
    public java.util.Map<String, String> sendEmailVerificationCode(
            @Valid @RequestBody EmailVerificationRequests.Send request
    ) {
        String devCode = emailVerificationService.sendCode(request.email());
        return devCode == null
                ? java.util.Map.of("delivery", "email")
                : java.util.Map.of("delivery", "server-log", "devCode", devCode);
    }

    @PostMapping("/email-verifications/confirm")
    public ResponseEntity<Void> confirmEmailVerificationCode(
            @Valid @RequestBody EmailVerificationRequests.Verify request
    ) {
        emailVerificationService.verifyCode(request.email(), request.code());
        return ResponseEntity.noContent().build();
    }

    @PostMapping
    public ResponseEntity<LocalAuthService.AuthenticatedUser> signup(@Valid @RequestBody SignupRequest request) {
        return ResponseEntity.ok(localAuthService.signup(request.userId(), request.email(), request.nickname(), request.password()));
    }

    @PostMapping("/login")
    public LocalAuthService.AuthenticatedUser login(@Valid @RequestBody LoginRequest request) {
        return localAuthService.login(request.userId(), request.password());
    }

    @PostMapping("/login/google")
    public ResponseEntity<?> googleLogin(@Valid @RequestBody GoogleLoginRequest request, HttpServletRequest http) {
        requireFrontendOrigin(http);
        return socialLogin(googleTokenVerifier.verify(googleCodeExchange.exchange(request.code())), request.termsAccepted());
    }

    @PostMapping("/login/naver")
    public ResponseEntity<?> naverLogin(@Valid @RequestBody NaverLoginRequest request, HttpServletRequest http) {
        requireFrontendOrigin(http);
        return socialLogin(naverOAuthClient.authenticate(request.code(), request.state()), request.termsAccepted());
    }

    @PostMapping("/login/kakao")
    public ResponseEntity<?> kakaoLogin(@Valid @RequestBody KakaoLoginRequest request, HttpServletRequest http) {
        requireFrontendOrigin(http);
        return socialLogin(kakaoOAuthClient.authenticate(request.code()), request.termsAccepted());
    }

    private ResponseEntity<?> socialLogin(SocialIdentity identity, boolean termsAccepted) {
        try {
            return ResponseEntity.ok(socialLoginService.loginIdentity(identity, termsAccepted));
        } catch (ResponseStatusException exception) {
            if (exception.getStatusCode().value() != 409) throw exception;
            return ResponseEntity.status(HttpStatus.CONFLICT).body(Map.of("linkTicket", socialLinkTickets.issue(identity)));
        }
    }

    public record GoogleLoginRequest(@NotBlank @Size(max = 4096) String code, boolean termsAccepted) {}

    public record NaverLoginRequest(@NotBlank @Size(max = 4096) String code, @NotBlank @Size(max = 128) String state,
                                    boolean termsAccepted) {}

    public record KakaoLoginRequest(@NotBlank @Size(max = 4096) String code, boolean termsAccepted) {}

    @PostMapping("/login/social/link")
    public LocalAuthService.AuthenticatedUser linkSocial(@Valid @RequestBody SocialLinkRequest request, HttpServletRequest http) {
        requireFrontendOrigin(http);
        return socialLoginService.linkIdentity(socialLinkTickets.consume(request.linkTicket()), request.userId(), request.password());
    }

    public record SocialLinkRequest(@NotBlank @Size(max = 128) String linkTicket,
                                    @NotBlank @Pattern(regexp = "[a-zA-Z0-9_-]{3,40}") String userId,
                                    @NotBlank @Size(max = 72) String password) {}

    private void requireFrontendOrigin(HttpServletRequest request) {
        if (!googleFrontendOrigin.equals(request.getHeader("Origin"))
                || !"XmlHttpRequest".equals(request.getHeader("X-Requested-With"))) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "잘못된 인증 요청입니다.");
        }
    }

    @GetMapping("/me")
    public LocalAuthService.AuthenticatedUser getCurrentUser(
            @RequestHeader(value = "Authorization", required = false) String authorization
    ) {
        return localAuthService.requireUser(extractToken(authorization));
    }

    @PostMapping("/me/session/extend")
    public LocalAuthService.AuthenticatedUser extendSession(
            @RequestHeader("Authorization") String authorization
    ) {
        return localAuthService.extendSession(extractToken(authorization));
    }

    @PostMapping("/me/password")
    public ResponseEntity<Void> changePassword(
            @RequestHeader(value = "Authorization", required = false) String authorization,
            @Valid @RequestBody ChangePasswordRequest request
    ) {
        String userId = localAuthService.requireUser(extractToken(authorization)).userId();
        localAuthService.changePassword(userId, request.currentPassword(), request.newPassword());
        return ResponseEntity.noContent().build();
    }

    @org.springframework.web.bind.annotation.DeleteMapping("/me/data")
    public ResponseEntity<Void> clearMyData(
            @RequestHeader(value = "Authorization", required = false) String authorization,
            @Valid @RequestBody ClearDataRequest request
    ) {
        String userId = localAuthService.requireUser(extractToken(authorization)).userId();
        localAuthService.clearUserData(userId, request.confirmEmail());
        return ResponseEntity.noContent().build();
    }

    @PostMapping("/logout")
    public ResponseEntity<Void> logout(
            @RequestHeader(value = "Authorization", required = false) String authorization
    ) {
        localAuthService.logout(extractToken(authorization));
        return ResponseEntity.noContent().build();
    }

    private String extractToken(String authorization) {
        if (authorization == null || !authorization.startsWith("Bearer ")) {
            throw new org.springframework.web.server.ResponseStatusException(
                    org.springframework.http.HttpStatus.UNAUTHORIZED,
                    "로그인 토큰이 필요합니다."
            );
        }
        return authorization.substring(7);
    }

    public record SignupRequest(
            @Email @NotBlank String email,
            @NotBlank @Pattern(regexp = "[a-zA-Z0-9_-]{3,40}") String userId,
            @NotBlank @Size(min = 2, max = 50) String nickname,
            @NotBlank @Size(min = 8, max = 72) String password
    ) {
    }

    public record ChangePasswordRequest(
            @NotBlank String currentPassword,
            @NotBlank @Size(min = 8, max = 72) String newPassword
    ) {
    }

    public record ClearDataRequest(@NotBlank String confirmEmail) {
    }

    public record LoginRequest(
            @NotBlank String userId,
            @NotBlank String password
    ) {
    }
}
