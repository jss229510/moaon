/** 서류 검토 데이터를 조회하고 저장합니다. */
package com.housing.domain.document.repository;

import com.housing.domain.document.entity.DocumentReviewEntity;
import java.util.List;
import java.util.Optional;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Lock;
import jakarta.persistence.LockModeType;

public interface DocumentReviewRepository extends JpaRepository<DocumentReviewEntity, Long> {
    @Query(value = "SELECT masked_file FROM document_reviews WHERE user_id = ?1 AND stored_file_name = ?2", nativeQuery = true)
    byte[] readMasked(Long userId, String fileId);
    @Modifying
    @Query(value = "UPDATE document_reviews SET masked_file = ?2 WHERE document_review_id = ?1 AND masked_file IS NULL", nativeQuery = true)
    int writeMasked(Long id, byte[] bytes);
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select d from DocumentReviewEntity d where d.userId = ?1 and d.storedFileName = ?2")
    Optional<DocumentReviewEntity> lockOwned(Long userId, String fileId);
    boolean existsByPreviousDocumentId(Long id);
    List<DocumentReviewEntity> findAllByUserIdOrderByCreatedAtDesc(Long userId);
    Optional<DocumentReviewEntity> findByUserIdAndStoredFileName(Long userId, String storedFileName);
}
