/** 소셜 계정 데이터를 DB 테이블에 매핑합니다. */
package com.housing.domain.social.entity;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.PrePersist;
import jakarta.persistence.Table;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import lombok.AccessLevel;
import lombok.Getter;
import lombok.NoArgsConstructor;

@Entity
@Table(name = "SOCIAL_ACCOUNTS")
@Getter
@NoArgsConstructor(access = AccessLevel.PROTECTED)
public class SocialAccountEntity {
    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    @Column(name = "SOCIAL_ACCOUNT_ID")
    private Long id;

    @Column(name = "USER_ID", nullable = false)
    private Long userId;

    @Column(name = "PROVIDER", nullable = false, length = 20)
    private String provider;

    @Column(name = "PROVIDER_USER_ID", nullable = false, length = 255)
    private String providerUserId;

    @Column(name = "PROVIDER_EMAIL", length = 255)
    private String providerEmail;

    @Column(name = "CREATED_AT", nullable = false)
    private OffsetDateTime createdAt;

    public SocialAccountEntity(Long userId, String provider, String providerUserId, String providerEmail) {
        this.userId = userId;
        this.provider = provider;
        this.providerUserId = providerUserId;
        this.providerEmail = providerEmail;
    }

    @PrePersist
    void onCreate() {
        createdAt = OffsetDateTime.now(ZoneOffset.UTC);
    }
}
