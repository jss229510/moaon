/** 커뮤니티 저장 서비스 동작을 검증합니다. */
package com.housing.domain.community.service;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.housing.domain.user.entity.UserEntity;
import com.housing.domain.user.repository.UserRepository;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.transaction.annotation.Transactional;

@SpringBootTest
@Transactional
class CommunityPersistenceServiceTest {
    @Autowired private UserRepository users;
    @Autowired private CommunityPersistenceService community;

    @Test
    void savesPostAndTogglesHelpful() {
        String id = "test-" + UUID.randomUUID().toString().substring(0, 12);
        Long userId = users.saveAndFlush(UserEntity.builder()
                .loginId(id).email(id + "@example.invalid")
                .password("unused").nickname("Test").build()).getId();
        var post = community.create(userId, "category", "title", "body");

        assertTrue(community.exists(post.getId()));
        assertTrue(community.toggleHelpful(post.getId(), userId));
        assertEquals(1, community.helpfulCount(post.getId()));
        assertTrue(community.helped(post.getId(), userId));
        assertFalse(community.toggleHelpful(post.getId(), userId));
        assertEquals(0, community.helpfulCount(post.getId()));
    }
}
