/** 소셜 계정 데이터를 조회하고 저장합니다. */
package com.housing.domain.social.repository;

import com.housing.domain.social.entity.SocialAccountEntity;
import java.util.Optional;
import org.springframework.data.jpa.repository.JpaRepository;

public interface SocialAccountRepository extends JpaRepository<SocialAccountEntity, Long> {
    Optional<SocialAccountEntity> findByProviderAndProviderUserId(String provider, String providerUserId);
    boolean existsByUserIdAndProvider(Long userId, String provider);
    void deleteByUserId(Long userId);
}
