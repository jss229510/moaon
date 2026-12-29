/** 로컬 인증 비즈니스 로직을 처리합니다. */
package com.housing.global.auth;

import com.housing.domain.social.repository.SocialAccountRepository;
import com.housing.domain.user.entity.UserEntity;
import com.housing.domain.user.repository.UserRepository;
import com.housing.domain.user.service.EmailVerificationService;
import com.housing.global.storage.LocalStateStore;
import com.housing.global.storage.UserStateRepository;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Comparator;
import java.util.Locale;
import java.util.stream.Stream;
import lombok.RequiredArgsConstructor;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.node.ObjectNode;

@Service
@RequiredArgsConstructor
public class LocalAuthService {
    private final LocalStateStore localStateStore;
    private final UserRepository userRepository;
    private final SocialAccountRepository socialAccountRepository;
    private final UserStateRepository userStateRepository;
    private final EmailVerificationService emailVerificationService;
    private final PasswordEncoder passwordEncoder;
    private final JwtTokenService jwtTokenService;

    @Value("${app.local-store.upload-path:./data/uploads}")
    private String uploadPath;

    @Transactional
    public AuthenticatedUser signup(String userId, String email, String nickname, String password) {
        String loginId = normalizeUserId(userId);
        String normalizedEmail = normalizeEmail(email);
        if (userRepository.existsByLoginId(loginId) || localStateStore.hasUser(loginId)) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "이미 사용 중인 사용자 ID입니다.");
        }
        if (userRepository.existsByEmail(normalizedEmail) || localStateStore.findUserIdByEmail(normalizedEmail).isPresent()) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "이미 사용 중인 이메일입니다.");
        }
        emailVerificationService.requireVerified(normalizedEmail);
        UserEntity user = userRepository.save(UserEntity.builder()
                .loginId(loginId).email(normalizedEmail).nickname(nickname.trim())
                .password(passwordEncoder.encode(password)).build());
        return createSession(user.getLoginId(), user.getEmail(), user.getNickname());
    }

    public AuthenticatedUser login(String userId, String password) {
        String loginId = normalizeUserId(userId);
        return userRepository.findByLoginId(loginId)
                .map(user -> loginDatabaseUser(user, password))
                .orElseGet(() -> loginLocalUser(loginId, password));
    }

    @Transactional
    public void changePassword(String userId, String currentPassword, String newPassword) {
        UserEntity user = userRepository.findByLoginId(userId).orElse(null);
        if (user != null) {
            if (user.getPassword() == null) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "소셜 로그인 계정은 비밀번호를 변경할 수 없습니다.");
            if (!passwordEncoder.matches(currentPassword, user.getPassword())) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "현재 비밀번호가 올바르지 않습니다.");
            user.changePassword(passwordEncoder.encode(newPassword));
            return;
        }
        ObjectNode account = localStateStore.getUserState(userId).withObject("account");
        if (account.has("provider")) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "소셜 로그인 계정은 비밀번호를 변경할 수 없습니다.");
        if (!passwordEncoder.matches(currentPassword, account.path("passwordHash").asString())) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "현재 비밀번호가 올바르지 않습니다.");
        localStateStore.updateUserState(userId, state -> {
            state.withObject("account").put("passwordHash", passwordEncoder.encode(newPassword));
            return state;
        });
    }

    @Transactional
    public void clearUserData(String userId, String confirmEmail) {
        UserEntity user = userRepository.findByLoginId(userId).orElse(null);
        if (user != null) {
            if (confirmEmail == null || !user.getEmail().equalsIgnoreCase(confirmEmail.trim())) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "확인 이메일이 계정 이메일과 일치하지 않습니다.");
            userStateRepository.deleteAllByUserId(user.getId());
            socialAccountRepository.deleteByUserId(user.getId());
            user.withdraw();
        } else {
            ObjectNode account = localStateStore.getUserState(userId).withObject("account");
            if (confirmEmail == null || !account.path("email").asString().equalsIgnoreCase(confirmEmail.trim())) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "확인 이메일이 계정 이메일과 일치하지 않습니다.");
        }
        if (localStateStore.hasUser(userId)) {
            localStateStore.updateUserState(userId, state -> {
                ObjectNode cleared = state.objectNode();
                cleared.set("account", state.get("account"));
                return cleared;
            });
        }
        deleteUploads(userId);
    }

    public AuthenticatedUser requireUser(String token) {
        String userId = jwtTokenService.requireSubject(token, "USER");
        UserEntity user = userRepository.findByLoginId(userId).orElse(null);
        if (user != null) {
            if (!user.isActive()) throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "사용할 수 없는 계정입니다.");
            return new AuthenticatedUser(userId, user.getEmail(), user.getNickname(), token);
        }
        if (!localStateStore.hasUser(userId)) throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "사용할 수 없는 계정입니다.");
        ObjectNode account = localStateStore.getUserState(userId).withObject("account");
        return new AuthenticatedUser(userId, account.path("email").asString(), account.path("nickname").asString(), token);
    }

    public AuthenticatedUser extendSession(String token) {
        AuthenticatedUser user = requireUser(token);
        AuthenticatedUser renewed = createSession(user.userId(), user.email(), user.nickname());
        jwtTokenService.revoke(token, "USER");
        return renewed;
    }

    public void logout(String token) { jwtTokenService.revoke(token, "USER"); }

    private AuthenticatedUser loginDatabaseUser(UserEntity user, String password) {
        if (!user.isActive() || user.getPassword() == null || !passwordEncoder.matches(password, user.getPassword())) throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "사용자 ID 또는 비밀번호가 올바르지 않습니다.");
        return createSession(user.getLoginId(), user.getEmail(), user.getNickname());
    }

    private AuthenticatedUser loginLocalUser(String userId, String password) {
        if (!localStateStore.hasUser(userId)) throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "사용자 ID 또는 비밀번호가 올바르지 않습니다.");
        ObjectNode account = localStateStore.getUserState(userId).withObject("account");
        if (!passwordEncoder.matches(password, account.path("passwordHash").asString())) throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "사용자 ID 또는 비밀번호가 올바르지 않습니다.");
        return createSession(userId, account.path("email").asString(), account.path("nickname").asString());
    }

    private void deleteUploads(String userId) {
        Path directory = Path.of(uploadPath).toAbsolutePath().normalize().resolve(userId);
        if (!Files.isDirectory(directory)) return;
        try (Stream<Path> paths = Files.walk(directory)) {
            for (Path path : paths.sorted(Comparator.reverseOrder()).toList()) Files.deleteIfExists(path);
        } catch (IOException exception) {
            throw new ResponseStatusException(HttpStatus.INTERNAL_SERVER_ERROR, "업로드 파일을 삭제하지 못했습니다.");
        }
    }

    private AuthenticatedUser createSession(String userId, String email, String nickname) {
        String token = jwtTokenService.issue(userId, "USER");
        return new AuthenticatedUser(userId, email, nickname, token);
    }

    private String normalizeUserId(String userId) {
        String normalized = userId.trim().toLowerCase(Locale.ROOT);
        if (!normalized.matches("[a-z0-9_-]{3,40}")) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "사용자 ID는 영문, 숫자, 밑줄, 하이픈 3~40자여야 합니다.");
        return normalized;
    }

    private String normalizeEmail(String email) { return email.trim().toLowerCase(Locale.ROOT); }

    public record AuthenticatedUser(String userId, String email, String nickname, String token) {}
}
