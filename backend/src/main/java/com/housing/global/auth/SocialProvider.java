package com.housing.global.auth;

import java.util.Locale;

/** 지원하는 소셜 로그인 제공자. 이름은 SOCIAL_ACCOUNTS.PROVIDER에 그대로 저장된다. */
public enum SocialProvider {
    GOOGLE("Google"),
    NAVER("네이버"),
    KAKAO("카카오");

    private final String label;

    SocialProvider(String label) { this.label = label; }

    public String label() { return label; }

    String loginIdPrefix() { return name().toLowerCase(Locale.ROOT) + "_"; }
}
