/** 저장된 정책 데이터를 조회하고 저장합니다. */
package com.housing.domain.policy.repository;

import com.housing.domain.policy.entity.SavedPolicyEntity;
import com.housing.domain.policy.entity.SavedPolicyId;
import java.util.List;
import org.springframework.data.jpa.repository.JpaRepository;

public interface SavedPolicyRepository extends JpaRepository<SavedPolicyEntity, SavedPolicyId> {
    List<SavedPolicyEntity> findAllByIdUserIdOrderByCreatedAtDesc(Long userId);
}
