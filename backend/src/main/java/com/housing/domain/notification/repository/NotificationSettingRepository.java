/** 알림 설정 데이터를 조회하고 저장합니다. */
package com.housing.domain.notification.repository;
import com.housing.domain.notification.entity.NotificationSettingEntity;
import java.util.Optional;
import org.springframework.data.jpa.repository.JpaRepository;
public interface NotificationSettingRepository extends JpaRepository<NotificationSettingEntity, Long> { Optional<NotificationSettingEntity> findByUserId(Long userId); }
