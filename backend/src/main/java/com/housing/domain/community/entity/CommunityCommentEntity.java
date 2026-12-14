/** 커뮤니티 댓글 데이터를 DB 테이블에 매핑합니다. */
package com.housing.domain.community.entity;

import jakarta.persistence.*;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import lombok.AccessLevel;
import lombok.Getter;
import lombok.NoArgsConstructor;

@Entity @Table(name = "COMMUNITY_COMMENTS") @Getter @NoArgsConstructor(access = AccessLevel.PROTECTED)
public class CommunityCommentEntity {
    @Id @GeneratedValue(strategy = GenerationType.IDENTITY) @Column(name = "COMMENT_ID") private Long id;
    @Column(name = "POST_ID", nullable = false) private Long postId;
    @Column(name = "USER_ID", nullable = false) private Long userId;
    @Column(name = "CONTENT", nullable = false) private String content;
    @Column(name = "IS_DELETED", nullable = false) private Boolean deleted;
    @Column(name = "CREATED_AT", nullable = false) private OffsetDateTime createdAt;
    @Column(name = "UPDATED_AT", nullable = false) private OffsetDateTime updatedAt;
    @PrePersist void onCreate() { OffsetDateTime now = OffsetDateTime.now(ZoneOffset.UTC); deleted = deleted == null ? false : deleted; createdAt = now; updatedAt = now; }
    @PreUpdate void onUpdate() { updatedAt = OffsetDateTime.now(ZoneOffset.UTC); }
}
