/** 정책 지역 데이터를 조회하고 저장합니다. */
package com.housing.domain.policy.repository;

import com.housing.domain.policy.entity.PolicyRegionEntity;
import java.util.List;
import org.springframework.data.jpa.repository.JpaRepository;

public interface PolicyRegionRepository extends JpaRepository<PolicyRegionEntity, Long> {
    List<PolicyRegionEntity> findAllByPolicyId(Long policyId);
}
