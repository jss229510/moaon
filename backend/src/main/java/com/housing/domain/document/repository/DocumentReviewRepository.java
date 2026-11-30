package com.housing.domain.document.repository;

import com.housing.domain.document.entity.DocumentReviewEntity;
import java.util.List;
import java.util.Optional;
import org.springframework.data.jpa.repository.JpaRepository;

public interface DocumentReviewRepository extends JpaRepository<DocumentReviewEntity, Long> {
    List<DocumentReviewEntity> findAllByUserIdOrderByCreatedAtDesc(Long userId);
    Optional<DocumentReviewEntity> findByUserIdAndStoredFileName(Long userId, String storedFileName);
}
