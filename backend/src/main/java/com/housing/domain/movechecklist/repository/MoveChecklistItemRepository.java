package com.housing.domain.movechecklist.repository;

import com.housing.domain.movechecklist.entity.MoveChecklistItemEntity;
import java.util.List;
import org.springframework.data.jpa.repository.JpaRepository;

public interface MoveChecklistItemRepository extends JpaRepository<MoveChecklistItemEntity, Long> {
    List<MoveChecklistItemEntity> findAllByUserIdOrderByDisplayOrderAsc(Long userId);
}
