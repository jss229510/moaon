package com.housing.global.auth;

import static com.housing.global.auth.OAuthHttp.text;

import java.util.regex.Pattern;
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

/** 카카오 인증 코드를 토큰으로 바꾸고 회원 정보와 인증된 이메일을 조회한다. */
@Component
public class KakaoOAuthClient {
    static final String TOKEN_URL = "https://kauth.kakao.com/oauth/token";
    static final String USER_URL = "https://kapi.kakao.com/v2/user/me";
    private static final Logger log = LoggerFactory.getLogger(KakaoOAuthClient.class);
    private static final Pattern ERROR_CODE = Pattern.compile("KOE\\d+");

    private final String clientId;
    private final String clientSecret;
    private final String redirectUri;
    private final RestClient http;

    @Autowired
    public KakaoOAuthClient(@Value("${app.kakao.client-id:}") String clientId,
                            @Value("${app.kakao.client-secret:}") String clientSecret,
                            @Value("${app.google.frontend-origin:http://localhost:5173}") String frontendOrigin) {
        this(clientId, clientSecret, frontendOrigin, OAuthHttp.builder());
    }

    KakaoOAuthClient(String clientId, String clientSecret, String frontendOrigin, RestClient.Builder http) {
        this.clientId = clientId.strip();
        this.clientSecret = clientSecret.strip();
        this.redirectUri = frontendOrigin + "/oauth/callback/kakao";
        this.http = http.build();
    }

    public SocialIdentity authenticate(String code) {
        if (clientId.isEmpty() || clientSecret.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "카카오 로그인이 설정되지 않았습니다.");
        }
        try {
            return readUser(fetchUser(exchange(code)));
        } catch (HttpClientErrorException exception) {
            var errorCode = ERROR_CODE.matcher(exception.getResponseBodyAsString());
            log.warn("카카오 로그인 요청 거부: HTTP {} {}", exception.getStatusCode().value(), errorCode.find() ? errorCode.group() : "");
            throw unauthorized();
        } catch (RestClientException exception) {
            log.warn("카카오 로그인 서버 통신 실패: {}", exception.getClass().getSimpleName());
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "카카오 인증 서비스에 연결할 수 없습니다.");
        }
    }

    private String exchange(String code) {
        var form = new LinkedMultiValueMap<String, String>();
        form.add("grant_type", "authorization_code");
        form.add("client_id", clientId);
        form.add("client_secret", clientSecret);
        form.add("redirect_uri", redirectUri);
        form.add("code", code);
        JsonNode body = http.post().uri(TOKEN_URL).contentType(MediaType.APPLICATION_FORM_URLENCODED)
                .accept(MediaType.APPLICATION_JSON).body(form).retrieve().body(JsonNode.class);
        String token = text(body, "access_token");
        if (token.isEmpty()) throw unauthorized();
        return token;
    }

    private JsonNode fetchUser(String accessToken) {
        return http.get().uri(USER_URL).headers(headers -> headers.setBearerAuth(accessToken))
                .accept(MediaType.APPLICATION_JSON).retrieve().body(JsonNode.class);
    }

    private static SocialIdentity readUser(JsonNode user) {
        if (user == null || !user.path("id").isIntegralNumber()) throw unauthorized();
        JsonNode account = user.path("kakao_account");
        String email = text(account, "email");
        // 다른 계정으로 넘어갔거나 인증되지 않은 이메일은 본인 것으로 볼 수 없다.
        if (email.isEmpty() || email.length() > 255 || !account.path("is_email_valid").booleanValue(false)
                || !account.path("is_email_verified").booleanValue(false)) {
            throw new ResponseStatusException(HttpStatus.valueOf(422), "카카오계정의 인증된 이메일이 필요합니다.");
        }
        return new SocialIdentity(SocialProvider.KAKAO, Long.toString(user.path("id").longValue()), email,
                text(account.path("profile"), "nickname"));
    }

    private static ResponseStatusException unauthorized() {
        return new ResponseStatusException(HttpStatus.UNAUTHORIZED, "카카오 인증이 만료되었거나 올바르지 않습니다.");
    }
}
