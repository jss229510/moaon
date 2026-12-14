/** 주거 정책 데이터를 조회하고 저장합니다. */
package com.housing.domain.policy.repository;

import com.housing.domain.policy.entity.HousingPolicyEntity;
import java.util.List;
import org.springframework.data.jpa.repository.JpaRepository;

public interface HousingPolicyRepository extends JpaRepository<HousingPolicyEntity, Long> {
    List<HousingPolicyEntity> findAllByStatusOrderByEndDateAsc(String status);
    List<HousingPolicyEntity> findAllByExternalPolicyId(String externalPolicyId);
}
