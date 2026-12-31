package com.housing.global.auth;

import java.net.http.HttpClient;
import java.time.Duration;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import org.springframework.web.client.RestClient;
import tools.jackson.databind.JsonNode;

/** 소셜 로그인 제공자와 통신할 때 함께 쓰는 HTTP 설정과 응답 처리. */
final class OAuthHttp {
    private OAuthHttp() {}

    static RestClient.Builder builder() {
        var factory = new JdkClientHttpRequestFactory(HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(3)).build());
        factory.setReadTimeout(Duration.ofSeconds(8));
        return RestClient.builder().requestFactory(factory);
    }

    static String text(JsonNode node, String field) {
        return node == null ? "" : node.path(field).stringValue("").strip();
    }
}
