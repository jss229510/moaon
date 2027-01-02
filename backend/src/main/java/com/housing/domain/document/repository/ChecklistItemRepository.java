/** 체크리스트 항목 데이터를 조회하고 저장합니다. */
package com.housing.domain.document.repository;

import com.housing.domain.document.entity.ChecklistItemEntity;
import java.util.List;
import org.springframework.data.jpa.repository.JpaRepository;

public interface ChecklistItemRepository extends JpaRepository<ChecklistItemEntity, Long> {
    List<ChecklistItemEntity> findAllByDocumentReviewIdOrderByDisplayOrderAsc(Long documentReviewId);

    interface AnalysisState {
        Long getDocumentReviewId();
        String getAnalysisStatus();
        String getItemType();
    }

    List<AnalysisState> findAllByDocumentReviewIdInAndItemTypeInOrderByDisplayOrderAsc(
            List<Long> documentReviewIds, List<String> itemTypes);
}
