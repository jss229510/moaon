package com.housing.domain.document.repository;

import com.housing.domain.document.entity.ChecklistItemEntity;
import java.util.List;
import org.springframework.data.jpa.repository.JpaRepository;

public interface ChecklistItemRepository extends JpaRepository<ChecklistItemEntity, Long> {
    List<ChecklistItemEntity> findAllByDocumentReviewIdOrderByDisplayOrderAsc(Long documentReviewId);
}
