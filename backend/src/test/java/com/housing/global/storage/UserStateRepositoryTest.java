/** 회원 상태 저장소 동작을 검증합니다. */
package com.housing.global.storage;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.housing.domain.user.entity.UserEntity;
import com.housing.domain.user.repository.UserRepository;
import jakarta.persistence.EntityManager;
import jakarta.persistence.PersistenceContext;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.ObjectMapper;

@SpringBootTest
@Transactional
class UserStateRepositoryTest {
    private final UserRepository users;
    private final UserStateRepository states;
    private final ObjectMapper mapper;
    @PersistenceContext private EntityManager entityManager;

    @Autowired
    UserStateRepositoryTest(UserRepository users, UserStateRepository states, ObjectMapper mapper) {
        this.users = users;
        this.states = states;
        this.mapper = mapper;
    }

    @Test
    void preservesArrayAndObjectValues() {
        String suffix = UUID.randomUUID().toString().substring(0, 12);
        Long userId = users.saveAndFlush(UserEntity.builder()
                .loginId("test-" + suffix)
                .email("test-" + suffix + "@example.invalid")
                .password("unused")
                .nickname("Test")
                .build()).getId();

        states.save(userId, "favorites", "[\"seoul\",\"busan\"]");
        states.save(userId, "conditions", "{\"weights\":{\"transport\":5},\"rentBudget\":null}");
        entityManager.flush();
        entityManager.clear();

        assertEquals(2, mapper.readTree(states.find(userId, "favorites").orElseThrow()).size());
        assertEquals(5, mapper.readTree(states.find(userId, "conditions").orElseThrow())
                .path("weights").path("transport").asInt());
        assertTrue(states.findAll(userId).containsKey("favorites"));

        states.save(userId, "favorites", "[\"incheon\"]");
        entityManager.flush();
        entityManager.clear();
        assertEquals(1, mapper.readTree(states.find(userId, "favorites").orElseThrow()).size());
        states.deleteAllByUserId(userId);
        assertTrue(states.findAll(userId).isEmpty());
    }
}
