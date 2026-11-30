package com.housing.domain.policy.repository;

import com.housing.domain.policy.entity.SavedPolicyEntity;
import com.housing.domain.policy.entity.SavedPolicyId;
import java.util.List;
import org.springframework.data.jpa.repository.JpaRepository;

public interface SavedPolicyRepository extends JpaRepository<SavedPolicyEntity, SavedPolicyId> {
    List<SavedPolicyEntity> findAllByIdUserIdOrderByCreatedAtDesc(Long userId);
}
