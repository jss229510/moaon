/** 커뮤니티 게시글 데이터를 DB 테이블에 매핑합니다. */
package com.housing.domain.community.entity;

import jakarta.persistence.*;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import lombok.AccessLevel;
import lombok.Getter;
import lombok.NoArgsConstructor;

@Entity @Table(name = "COMMUNITY_POSTS") @Getter @NoArgsConstructor(access = AccessLevel.PROTECTED)
public class CommunityPostEntity {
    @Id @GeneratedValue(strategy = GenerationType.IDENTITY) @Column(name = "POST_ID") private Long id;
    @Column(name = "USER_ID", nullable = false) private Long userId;
    @Column(name = "CATEGORY", nullable = false, length = 30) private String category;
    @Column(name = "TITLE", nullable = false, length = 200) private String title;
    @Column(name = "CONTENT", nullable = false) private String content;
    @Column(name = "VIEW_COUNT", nullable = false) private Long viewCount;
    @Column(name = "IS_DELETED", nullable = false) private Boolean deleted;
    @Column(name = "CREATED_AT", nullable = false) private OffsetDateTime createdAt;
    @Column(name = "UPDATED_AT", nullable = false) private OffsetDateTime updatedAt;
    public CommunityPostEntity(Long userId, String category, String title, String content) {
        this.userId = userId;
        this.category = category;
        this.title = title;
        this.content = content;
    }
    @PrePersist void onCreate() { OffsetDateTime now = OffsetDateTime.now(ZoneOffset.UTC); viewCount = viewCount == null ? 0L : viewCount; deleted = deleted == null ? false : deleted; createdAt = now; updatedAt = now; }
    @PreUpdate void onUpdate() { updatedAt = OffsetDateTime.now(ZoneOffset.UTC); }
}
