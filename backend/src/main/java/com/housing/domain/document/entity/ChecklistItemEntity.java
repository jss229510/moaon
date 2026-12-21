/** 체크리스트 항목 데이터를 DB 테이블에 매핑합니다. */
package com.housing.domain.document.entity;

import jakarta.persistence.*;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import lombok.AccessLevel;
import lombok.Getter;
import lombok.NoArgsConstructor;
import org.hibernate.annotations.ColumnTransformer;

@Entity @Table(name = "CHECKLIST_ITEMS") @Getter @NoArgsConstructor(access = AccessLevel.PROTECTED)
public class ChecklistItemEntity {
    @Id @GeneratedValue(strategy = GenerationType.IDENTITY) @Column(name = "CHECKLIST_ITEM_ID") private Long id;
    @Column(name = "DOCUMENT_REVIEW_ID", nullable = false) private Long documentReviewId;
    @Column(name = "ITEM_TYPE", nullable = false, length = 30) private String itemType;
    @Column(name = "TITLE", nullable = false, length = 150) private String title;
    @Column(name = "DESCRIPTION", length = 500) private String description;
    @Column(name = "IS_COMPLETED", nullable = false) private Boolean completed;
    @Column(name = "DISPLAY_ORDER", nullable = false) private Integer displayOrder;
    @Column(name = "ANALYSIS_STATUS", length = 20) private String analysisStatus;
    @Column(name = "ANALYSIS_RESULT", columnDefinition = "jsonb")
    @ColumnTransformer(read = "analysis_result::text", write = "?::jsonb")
    private String analysisResult;
    public ChecklistItemEntity(Long reviewId, String itemType, String title, int order, String status) {
        this.documentReviewId = reviewId;
        this.itemType = itemType;
        this.title = title;
        this.displayOrder = order;
        this.analysisStatus = status;
    }
    public void review(String status, String result) {
        analysisStatus = status;
        analysisResult = result;
    }
    @Column(name = "CREATED_AT", nullable = false) private OffsetDateTime createdAt;
    @Column(name = "UPDATED_AT", nullable = false) private OffsetDateTime updatedAt;
    @PrePersist void onCreate() { OffsetDateTime now = OffsetDateTime.now(ZoneOffset.UTC); completed = completed == null ? false : completed; createdAt = now; updatedAt = now; }
    @PreUpdate void onUpdate() { updatedAt = OffsetDateTime.now(ZoneOffset.UTC); }
}
