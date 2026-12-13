/** 커뮤니티 게시글 데이터를 조회하고 저장합니다. */
package com.housing.domain.community.repository;

import com.housing.domain.community.entity.CommunityPostEntity;
import java.util.List;
import org.springframework.data.jpa.repository.JpaRepository;

public interface CommunityPostRepository extends JpaRepository<CommunityPostEntity, Long> {
    List<CommunityPostEntity> findAllByCategoryOrderByCreatedAtDesc(String category);
    List<CommunityPostEntity> findAllByDeletedFalseOrderByCreatedAtDesc();
}
