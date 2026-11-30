package com.housing.domain.community.repository;

import com.housing.domain.community.entity.CommunityPostHelpfulEntity;
import com.housing.domain.community.entity.CommunityPostHelpfulId;
import org.springframework.data.jpa.repository.JpaRepository;

public interface CommunityPostHelpfulRepository extends JpaRepository<CommunityPostHelpfulEntity, CommunityPostHelpfulId> {
    long countByIdPostId(Long postId);
    boolean existsByIdPostIdAndIdUserId(Long postId, Long userId);
}
