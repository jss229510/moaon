package com.housing.global.auth;

import static com.housing.global.auth.OAuthHttp.text;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Component;
import org.springframework.util.LinkedMultiValueMap;
import org.springframework.web.client.HttpClientErrorException;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientException;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.JsonNode;

/** 네이버 인증 코드를 토큰으로 바꾸고 회원 프로필을 조회한다. */
@Component
public class NaverOAuthClient {
    static final String TOKEN_URL = "https://nid.naver.com/oauth2.0/token";
    static final String PROFILE_URL = "https://openapi.naver.com/v1/nid/me";
    private static final Logger log = LoggerFactory.getLogger(NaverOAuthClient.class);

    private final String clientId;
    private final String clientSecret;
    private final RestClient http;

    @Autowired
    public NaverOAuthClient(@Value("${app.naver.client-id:}") String clientId,
                            @Value("${app.naver.client-secret:}") String clientSecret) {
        this(clientId, clientSecret, OAuthHttp.builder());
    }

    NaverOAuthClient(String clientId, String clientSecret, RestClient.Builder http) {
        this.clientId = clientId.strip();
        this.clientSecret = clientSecret.strip();
        this.http = http.build();
    }

    public SocialIdentity authenticate(String code, String state) {
        if (clientId.isEmpty() || clientSecret.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "네이버 로그인이 설정되지 않았습니다.");
        }
        try {
            return readProfile(fetchProfile(exchange(code, state)));
        } catch (HttpClientErrorException exception) {
            log.warn("네이버 로그인 요청 거부: HTTP {}", exception.getStatusCode().value());
            throw unauthorized();
        } catch (RestClientException exception) {
            log.warn("네이버 로그인 서버 통신 실패: {}", exception.getClass().getSimpleName());
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "네이버 인증 서비스에 연결할 수 없습니다.");
        }
    }

    private String exchange(String code, String state) {
        var form = new LinkedMultiValueMap<String, String>();
        form.add("grant_type", "authorization_code");
        form.add("client_id", clientId);
        form.add("client_secret", clientSecret);
        form.add("code", code);
        form.add("state", state);
        JsonNode body = http.post().uri(TOKEN_URL).contentType(MediaType.APPLICATION_FORM_URLENCODED)
                .accept(MediaType.APPLICATION_JSON).body(form).retrieve().body(JsonNode.class);
        String token = text(body, "access_token");
        // 네이버는 코드가 만료되거나 키가 틀려도 HTTP 200에 error를 담아 응답할 수 있다.
        if (token.isEmpty()) {
            log.warn("네이버 토큰 발급 실패: {}", text(body, "error"));
            throw unauthorized();
        }
        return token;
    }

    private JsonNode fetchProfile(String accessToken) {
        JsonNode body = http.get().uri(PROFILE_URL).headers(headers -> headers.setBearerAuth(accessToken))
                .accept(MediaType.APPLICATION_JSON).retrieve().body(JsonNode.class);
        if (!"00".equals(text(body, "resultcode"))) {
            log.warn("네이버 프로필 조회 실패: {}", text(body, "resultcode"));
            throw unauthorized();
        }
        return body.path("response");
    }

    private static SocialIdentity readProfile(JsonNode profile) {
        String subject = text(profile, "id");
        String email = text(profile, "email");
        if (subject.isEmpty() || subject.length() > 255 || email.length() > 255) throw unauthorized();
        // 이메일은 사용자가 동의 화면에서 제외할 수 있다.
        if (email.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.valueOf(422), "네이버 이메일 제공에 동의해 주세요.");
        }
        String nickname = text(profile, "nickname");
        return new SocialIdentity(SocialProvider.NAVER, subject, email, nickname.isEmpty() ? text(profile, "name") : nickname);
    }

    private static ResponseStatusException unauthorized() {
        return new ResponseStatusException(HttpStatus.UNAUTHORIZED, "네이버 인증이 만료되었거나 올바르지 않습니다.");
    }
}
