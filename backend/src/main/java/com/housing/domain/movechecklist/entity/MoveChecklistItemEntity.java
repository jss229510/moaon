/** 이사 체크리스트 항목 데이터를 DB 테이블에 매핑합니다. */
package com.housing.domain.movechecklist.entity;

import jakarta.persistence.*;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import lombok.AccessLevel;
import lombok.Getter;
import lombok.NoArgsConstructor;

@Entity @Table(name = "MOVE_CHECKLIST_ITEMS") @Getter @NoArgsConstructor(access = AccessLevel.PROTECTED)
public class MoveChecklistItemEntity {
    @Id @GeneratedValue(strategy = GenerationType.IDENTITY) @Column(name = "MOVE_CHECKLIST_ITEM_ID") private Long id;
    @Column(name = "USER_ID", nullable = false) private Long userId;
    @Column(name = "TITLE", nullable = false, length = 150) private String title;
    @Column(name = "DESCRIPTION") private String description;
    @Column(name = "CATEGORY", length = 30) private String category;
    @Column(name = "DUE_DATE") private LocalDate dueDate;
    @Column(name = "IS_COMPLETED", nullable = false) private Boolean completed;
    @Column(name = "DISPLAY_ORDER", nullable = false) private Integer displayOrder;
    @Column(name = "CREATED_AT", nullable = false) private OffsetDateTime createdAt;
    @Column(name = "UPDATED_AT", nullable = false) private OffsetDateTime updatedAt;
    @Column(name = "CLIENT_ITEM_ID", length = 100) private String clientItemId;
    @Column(name = "DUE_OFFSET_DAYS") private Short dueOffsetDays;
    @Column(name = "MEMO") private String memo;
    @Column(name = "LINK_TARGET", length = 100) private String linkTarget;
    @Column(name = "IS_REGION_RELATED") private Boolean regionRelated;

    public MoveChecklistItemEntity(Long userId, String clientItemId) {
        this.userId = userId;
        this.clientItemId = clientItemId;
    }

    public void updateFromState(String title, String description, String category, Short dueOffsetDays,
                                boolean completed, int displayOrder, String memo, String linkTarget,
                                boolean regionRelated) {
        this.title = title;
        this.description = description;
        this.category = category;
        this.dueOffsetDays = dueOffsetDays;
        this.completed = completed;
        this.displayOrder = displayOrder;
        this.memo = memo;
        this.linkTarget = linkTarget;
        this.regionRelated = regionRelated;
    }
    @PrePersist void onCreate() { OffsetDateTime now = OffsetDateTime.now(ZoneOffset.UTC); completed = completed == null ? false : completed; displayOrder = displayOrder == null ? 0 : displayOrder; createdAt = now; updatedAt = now; }
    @PreUpdate void onUpdate() { updatedAt = OffsetDateTime.now(ZoneOffset.UTC); }
}
