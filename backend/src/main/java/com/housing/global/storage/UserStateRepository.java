/** 회원 상태 데이터를 조회하고 저장합니다. */
package com.housing.global.storage;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.transaction.annotation.Transactional;

public interface UserStateRepository extends JpaRepository<UserStateEntity, UserStateId> {
    List<UserStateEntity> findAllByIdUserId(Long userId);

    void deleteAllByIdUserId(Long userId);

    default Optional<String> find(Long userId, String key) {
        return findById(new UserStateId(userId, key)).map(UserStateEntity::getValue);
    }

    default Map<String, String> findAll(Long userId) {
        Map<String, String> states = new LinkedHashMap<>();
        findAllByIdUserId(userId).forEach(state -> states.put(state.getId().getStateKey(), state.getValue()));
        return states;
    }

    @Transactional
    default void save(Long userId, String key, String json) {
        UserStateId id = new UserStateId(userId, key);
        UserStateEntity state = findById(id).orElseGet(() -> new UserStateEntity(userId, key, json));
        state.changeValue(json);
        save(state);
    }

    @Transactional
    default void deleteAllByUserId(Long userId) {
        deleteAllByIdUserId(userId);
    }
}
