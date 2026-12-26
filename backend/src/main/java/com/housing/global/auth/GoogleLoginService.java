package com.housing.global.auth;

import com.housing.domain.social.entity.SocialAccountEntity;
import com.housing.domain.social.repository.SocialAccountRepository;
import com.housing.domain.user.entity.UserEntity;
import com.housing.domain.user.repository.UserRepository;
import com.housing.global.storage.LocalStateStore;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HexFormat;
import java.util.Locale;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

@Service
@RequiredArgsConstructor
public class GoogleLoginService {
    private final GoogleTokenVerifier verifier;
    private final UserRepository users;
    private final SocialAccountRepository socialAccounts;
    private final LocalStateStore localStateStore;
    private final JwtTokenService jwt;
    private final PasswordEncoder passwordEncoder;

    @Transactional
    public LocalAuthService.AuthenticatedUser login(String credential, boolean termsAccepted) {
        return loginIdentity(verifier.verify(credential), termsAccepted);
    }

    @Transactional
    public LocalAuthService.AuthenticatedUser loginIdentity(GoogleTokenVerifier.Identity identity, boolean termsAccepted) {
        SocialAccountEntity social = socialAccounts.findByProviderAndProviderUserId("GOOGLE", identity.subject()).orElse(null);
        UserEntity user;
        if (social != null) {
            user = users.findById(social.getUserId()).orElseThrow(() -> new ResponseStatusException(HttpStatus.UNAUTHORIZED, "사용할 수 없는 계정입니다."));
        } else {
            if (!termsAccepted) {
                throw new ResponseStatusException(HttpStatus.PRECONDITION_REQUIRED, "처음 Google 계정으로 가입하려면 필수 약관에 동의해 주세요.");
            }
            String email = identity.email().trim().toLowerCase(Locale.ROOT);
            // 같은 이메일이라는 이유만으로 기존 계정에 소셜 계정을 연결하지 않는다.
            if (users.existsByEmail(email) || localStateStore.findUserIdByEmail(email).isPresent()) {
                throw new ResponseStatusException(HttpStatus.CONFLICT, "이미 가입된 이메일입니다. 기존 로그인 방법을 사용해 주세요.");
            }
            String loginId = loginId(identity.subject());
            if (users.existsByLoginId(loginId) || localStateStore.hasUser(loginId)) {
                throw new ResponseStatusException(HttpStatus.CONFLICT, "계정을 생성할 수 없습니다. 관리자에게 문의해 주세요.");
            }
            String nickname = identity.name().strip();
            if (nickname.isEmpty()) nickname = "Google 사용자";
            if (nickname.length() > 50) nickname = nickname.substring(0, 50);
            user = users.saveAndFlush(UserEntity.builder().loginId(loginId).email(email).nickname(nickname).build());
            socialAccounts.saveAndFlush(new SocialAccountEntity(user.getId(), "GOOGLE", identity.subject(), email));
        }
        if (!user.isActive()) throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "사용할 수 없는 계정입니다.");
        return new LocalAuthService.AuthenticatedUser(user.getLoginId(), user.getEmail(), user.getNickname(), jwt.issue(user.getLoginId(), "USER"));
    }

    @Transactional
    public LocalAuthService.AuthenticatedUser linkExisting(String credential, String loginId, String password) {
        return linkIdentity(verifier.verify(credential), loginId, password);
    }

    @Transactional
    public LocalAuthService.AuthenticatedUser linkIdentity(GoogleTokenVerifier.Identity identity, String loginId, String password) {
        String normalized = loginId.trim().toLowerCase(Locale.ROOT);
        UserEntity user = users.findByLoginId(normalized).orElse(null);
        // 두 계정의 소유권을 모두 증명해야 한다. 이메일 일치만으로는 연결하지 않는다.
        if (user == null || !user.isActive() || user.getPassword() == null
                || !user.getEmail().equalsIgnoreCase(identity.email().trim())
                || !passwordEncoder.matches(password, user.getPassword())) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "계정 정보를 확인해 주세요.");
        }
        SocialAccountEntity existing = socialAccounts.findByProviderAndProviderUserId("GOOGLE", identity.subject()).orElse(null);
        if (existing != null && !existing.getUserId().equals(user.getId())) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "이미 다른 계정에 연결된 Google 계정입니다.");
        }
        if (existing == null) {
            if (socialAccounts.existsByUserIdAndProvider(user.getId(), "GOOGLE")) {
                throw new ResponseStatusException(HttpStatus.CONFLICT, "이미 다른 Google 계정이 연결되어 있습니다.");
            }
            socialAccounts.saveAndFlush(new SocialAccountEntity(user.getId(), "GOOGLE", identity.subject(), identity.email().trim().toLowerCase(Locale.ROOT)));
        }
        return new LocalAuthService.AuthenticatedUser(user.getLoginId(), user.getEmail(), user.getNickname(), jwt.issue(user.getLoginId(), "USER"));
    }

    private static String loginId(String subject) {
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256").digest(subject.getBytes(StandardCharsets.UTF_8));
            return "google_" + HexFormat.of().formatHex(digest, 0, 16);
        } catch (NoSuchAlgorithmException exception) {
            throw new IllegalStateException(exception);
        }
    }
}
