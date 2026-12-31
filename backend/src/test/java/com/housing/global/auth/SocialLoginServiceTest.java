package com.housing.global.auth;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

import com.housing.domain.social.entity.SocialAccountEntity;
import com.housing.domain.social.repository.SocialAccountRepository;
import com.housing.domain.user.entity.UserEntity;
import com.housing.domain.user.repository.UserRepository;
import com.housing.global.storage.LocalStateStore;
import java.util.Optional;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.web.server.ResponseStatusException;

class SocialLoginServiceTest {
    private static final SocialIdentity GOOGLE = new SocialIdentity(SocialProvider.GOOGLE, "subject", "user@example.com", "사용자");
    private static final SocialIdentity NAVER = new SocialIdentity(SocialProvider.NAVER, "subject", "user@example.com", "");
    private final UserRepository users = mock(UserRepository.class);
    private final SocialAccountRepository socials = mock(SocialAccountRepository.class);
    private final LocalStateStore local = mock(LocalStateStore.class);
    private final JwtTokenService jwt = mock(JwtTokenService.class);
    private final PasswordEncoder passwords = mock(PasswordEncoder.class);
    private final SocialLoginService service = new SocialLoginService(users, socials, local, jwt, passwords);

    @BeforeEach
    void prepare() {
        when(local.findUserIdByEmail(anyString())).thenReturn(Optional.empty());
    }

    @Test
    void createsAccountOnlyForVerifiedIdentity() {
        when(users.saveAndFlush(any(UserEntity.class))).thenAnswer(invocation -> {
            UserEntity user = invocation.getArgument(0);
            ReflectionTestUtils.setField(user, "id", 42L);
            return user;
        });
        when(jwt.issue(anyString(), eq("USER"))).thenReturn("session-token");
        var result = service.loginIdentity(GOOGLE, true);
        assertTrue(result.userId().startsWith("google_"));
        assertEquals("session-token", result.token());
        verify(socials).saveAndFlush(argThat(account -> account.getUserId() == 42L && account.getProviderUserId().equals("subject")));
    }

    @Test
    void existingEmailIsNotAutomaticallyLinked() {
        when(users.existsByEmail("user@example.com")).thenReturn(true);
        assertThrows(ResponseStatusException.class, () -> service.loginIdentity(GOOGLE, true));
        verify(users, never()).saveAndFlush(any());
        verify(socials, never()).saveAndFlush(any());
        verify(jwt, never()).issue(anyString(), anyString());
    }

    @Test
    void linkedAccountUsesStoredUserAndRejectsWithdrawn() {
        UserEntity user = UserEntity.builder().loginId("known").email("user@example.com").nickname("사용자").build();
        ReflectionTestUtils.setField(user, "id", 42L);
        when(socials.findByProviderAndProviderUserId("GOOGLE", "subject")).thenReturn(Optional.of(new SocialAccountEntity(42L, "GOOGLE", "subject", "user@example.com")));
        when(users.findById(42L)).thenReturn(Optional.of(user));
        when(jwt.issue("known", "USER")).thenReturn("token");
        assertEquals("known", service.loginIdentity(GOOGLE, false).userId());
        user.withdraw();
        assertThrows(ResponseStatusException.class, () -> service.loginIdentity(GOOGLE, false));
        verify(jwt, times(1)).issue(anyString(), anyString());
    }

    @Test
    void sameSubjectFromAnotherProviderIsASeparateAccount() {
        UserEntity google = UserEntity.builder().loginId("google-user").email("other@example.com").nickname("사용자").build();
        when(socials.findByProviderAndProviderUserId("GOOGLE", "subject")).thenReturn(Optional.of(new SocialAccountEntity(7L, "GOOGLE", "subject", "other@example.com")));
        when(users.findById(7L)).thenReturn(Optional.of(google));
        when(users.saveAndFlush(any(UserEntity.class))).thenAnswer(invocation -> {
            UserEntity user = invocation.getArgument(0);
            ReflectionTestUtils.setField(user, "id", 42L);
            return user;
        });
        var result = service.loginIdentity(NAVER, true);
        assertTrue(result.userId().matches("naver_[0-9a-f]{32}"));
        assertEquals("네이버 사용자", result.nickname());
        verify(socials).saveAndFlush(argThat(account -> account.getUserId() == 42L && account.getProvider().equals("NAVER")));
    }

    @Test
    void newAccountRequiresTermsAcceptance() {
        assertThrows(ResponseStatusException.class, () -> service.loginIdentity(GOOGLE, false));
        verify(users, never()).saveAndFlush(any());
        verify(socials, never()).saveAndFlush(any());
        verify(jwt, never()).issue(anyString(), anyString());
    }

    @Test
    void linksExistingAccountOnlyWithMatchingVerifiedGoogleIdentityAndPassword() {
        UserEntity user = UserEntity.builder().loginId("known").email("user@example.com").nickname("사용자").password("hash").build();
        ReflectionTestUtils.setField(user, "id", 42L);
        when(users.findByLoginId("known")).thenReturn(Optional.of(user));
        when(passwords.matches("correct", "hash")).thenReturn(true);
        when(jwt.issue("known", "USER")).thenReturn("token");
        assertEquals("known", service.linkIdentity(GOOGLE, "known", "correct").userId());
        verify(socials).saveAndFlush(argThat(account -> account.getUserId() == 42L && account.getProviderUserId().equals("subject")));
        verify(users, never()).saveAndFlush(any());
    }

    @Test
    void wrongPasswordOrDifferentEmailNeverLinks() {
        UserEntity user = UserEntity.builder().loginId("known").email("other@example.com").nickname("사용자").password("hash").build();
        ReflectionTestUtils.setField(user, "id", 42L);
        when(users.findByLoginId("known")).thenReturn(Optional.of(user));
        assertThrows(ResponseStatusException.class, () -> service.linkIdentity(GOOGLE, "known", "wrong"));
        when(passwords.matches("correct", "hash")).thenReturn(true);
        assertThrows(ResponseStatusException.class, () -> service.linkIdentity(GOOGLE, "known", "correct"));
        verify(socials, never()).saveAndFlush(any());
        verify(jwt, never()).issue(anyString(), anyString());
    }

    @Test
    void cannotRelinkGoogleIdentityBelongingToAnotherUser() {
        UserEntity user = UserEntity.builder().loginId("known").email("user@example.com").nickname("사용자").password("hash").build();
        ReflectionTestUtils.setField(user, "id", 42L);
        when(users.findByLoginId("known")).thenReturn(Optional.of(user));
        when(passwords.matches("correct", "hash")).thenReturn(true);
        when(socials.findByProviderAndProviderUserId("GOOGLE", "subject")).thenReturn(Optional.of(new SocialAccountEntity(99L, "GOOGLE", "subject", "user@example.com")));
        assertThrows(ResponseStatusException.class, () -> service.linkIdentity(GOOGLE, "known", "correct"));
        verify(socials, never()).saveAndFlush(any());
    }
}
