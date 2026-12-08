package com.housing.domain.admin.repository;

import com.housing.domain.admin.entity.AdminAccountEntity;
import java.util.Optional;
import org.springframework.data.jpa.repository.JpaRepository;

public interface AdminAccountRepository extends JpaRepository<AdminAccountEntity, Short> {
    Optional<AdminAccountEntity> findByEmailIgnoreCase(String email);
}
