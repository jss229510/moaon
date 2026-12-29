/** 관리자 계정 데이터를 조회하고 저장합니다. */
package com.housing.domain.admin.repository;

import com.housing.domain.admin.entity.AdminAccountEntity;
import java.util.Optional;
import org.springframework.data.jpa.repository.JpaRepository;

public interface AdminAccountRepository extends JpaRepository<AdminAccountEntity, Short> {
    Optional<AdminAccountEntity> findByLoginIdIgnoreCase(String loginId);
}
