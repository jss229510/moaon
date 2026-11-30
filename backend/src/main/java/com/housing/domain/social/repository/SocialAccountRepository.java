package com.housing.domain.social.repository;

import com.housing.domain.social.entity.SocialAccountEntity;
import java.util.Optional;
import org.springframework.data.jpa.repository.JpaRepository;

public interface SocialAccountRepository extends JpaRepository<SocialAccountEntity, Long> {
    Optional<SocialAccountEntity> findByProviderAndProviderUserId(String provider, String providerUserId);
    boolean existsByUserIdAndProvider(Long userId, String provider);
    void deleteByUserId(Long userId);
}
