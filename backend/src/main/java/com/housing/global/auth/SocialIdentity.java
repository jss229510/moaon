package com.housing.global.auth;

/** 제공자 서버에서 직접 확인한 소셜 계정 정보. subject는 제공자 안에서 바뀌지 않는 회원 식별값이다. */
public record SocialIdentity(SocialProvider provider, String subject, String email, String name) {}
