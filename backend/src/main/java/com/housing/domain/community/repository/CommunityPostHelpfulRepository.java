/** 커뮤니티 게시글 도움돼요 데이터를 조회하고 저장합니다. */
package com.housing.domain.community.repository;

import com.housing.domain.community.entity.CommunityPostHelpfulEntity;
import com.housing.domain.community.entity.CommunityPostHelpfulId;
import org.springframework.data.jpa.repository.JpaRepository;

public interface CommunityPostHelpfulRepository extends JpaRepository<CommunityPostHelpfulEntity, CommunityPostHelpfulId> {
    long countByIdPostId(Long postId);
    boolean existsByIdPostIdAndIdUserId(Long postId, Long userId);
}
