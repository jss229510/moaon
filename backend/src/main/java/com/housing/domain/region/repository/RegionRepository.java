/** 지역 데이터를 조회하고 저장합니다. */
package com.housing.domain.region.repository;

import com.housing.domain.region.entity.RegionEntity;
import java.util.List;
import java.util.Optional;
import org.springframework.data.jpa.repository.JpaRepository;

public interface RegionRepository extends JpaRepository<RegionEntity, Long> {

    List<RegionEntity> findByDisplayNameContainingIgnoreCaseOrderByDisplayNameAsc(String keyword);
    Optional<RegionEntity> findByDisplayName(String displayName);
    List<RegionEntity> findAllBySidoAndSigungu(String sido, String sigungu);
    List<RegionEntity> findAllBySigungu(String sigungu);
}
