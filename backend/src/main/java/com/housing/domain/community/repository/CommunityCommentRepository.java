package com.housing.domain.community.repository;

import com.housing.domain.community.entity.CommunityCommentEntity;
import java.util.List;
import org.springframework.data.jpa.repository.JpaRepository;

public interface CommunityCommentRepository extends JpaRepository<CommunityCommentEntity, Long> {
    List<CommunityCommentEntity> findAllByPostIdOrderByCreatedAtAsc(Long postId);
}
