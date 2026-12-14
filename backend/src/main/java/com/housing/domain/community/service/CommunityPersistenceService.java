/** 커뮤니티 저장 비즈니스 로직을 처리합니다. */
package com.housing.domain.community.service;

import com.housing.domain.community.entity.CommunityPostEntity;
import com.housing.domain.community.entity.CommunityPostHelpfulEntity;
import com.housing.domain.community.entity.CommunityPostHelpfulId;
import com.housing.domain.community.repository.CommunityPostHelpfulRepository;
import com.housing.domain.community.repository.CommunityPostRepository;
import java.util.List;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

@Service
@RequiredArgsConstructor
public class CommunityPersistenceService {
    private final CommunityPostRepository posts;
    private final CommunityPostHelpfulRepository helpfuls;

    public List<CommunityPostEntity> list() {
        return posts.findAllByDeletedFalseOrderByCreatedAtDesc();
    }

    @Transactional
    public CommunityPostEntity create(Long userId, String category, String title, String content) {
        return posts.save(new CommunityPostEntity(userId, category, title, content));
    }

    public boolean exists(Long postId) {
        return posts.findById(postId).filter(post -> !post.getDeleted()).isPresent();
    }

    public long helpfulCount(Long postId) {
        return helpfuls.countByIdPostId(postId);
    }

    public boolean helped(Long postId, Long userId) {
        return helpfuls.existsByIdPostIdAndIdUserId(postId, userId);
    }

    @Transactional
    public boolean toggleHelpful(Long postId, Long userId) {
        if (!exists(postId)) throw new ResponseStatusException(HttpStatus.NOT_FOUND);
        CommunityPostHelpfulId id = new CommunityPostHelpfulId(postId, userId);
        if (helpfuls.existsById(id)) {
            helpfuls.deleteById(id);
            return false;
        }
        helpfuls.save(new CommunityPostHelpfulEntity(postId, userId));
        return true;
    }
}
