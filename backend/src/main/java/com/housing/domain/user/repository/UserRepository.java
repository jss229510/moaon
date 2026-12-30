/** 회원 데이터를 조회하고 저장합니다. */
package com.housing.domain.user.repository;

import com.housing.domain.user.entity.UserEntity;
import java.util.Optional;
import org.springframework.data.jpa.repository.JpaRepository;

public interface UserRepository extends JpaRepository<UserEntity, Long> {

    boolean existsByEmail(String email);

    boolean existsByLoginId(String loginId);

    Optional<UserEntity> findByEmail(String email);

    Optional<UserEntity> findByLoginId(String loginId);

    @org.springframework.data.jpa.repository.Lock(jakarta.persistence.LockModeType.PESSIMISTIC_WRITE)
    @org.springframework.data.jpa.repository.Query("select u from UserEntity u where u.loginId = :loginId")
    Optional<UserEntity> lockByLoginId(@org.springframework.data.repository.query.Param("loginId") String loginId);
}
