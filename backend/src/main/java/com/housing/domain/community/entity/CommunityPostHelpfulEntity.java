/** 커뮤니티 게시글 도움돼요 데이터를 DB 테이블에 매핑합니다. */
package com.housing.domain.community.entity;

import jakarta.persistence.Column;
import jakarta.persistence.EmbeddedId;
import jakarta.persistence.Entity;
import jakarta.persistence.PrePersist;
import jakarta.persistence.Table;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import lombok.AccessLevel;
import lombok.Getter;
import lombok.NoArgsConstructor;

@Entity
@Table(name = "COMMUNITY_POST_HELPFULS")
@Getter
@NoArgsConstructor(access = AccessLevel.PROTECTED)
public class CommunityPostHelpfulEntity {
    @EmbeddedId private CommunityPostHelpfulId id;
    @Column(name = "CREATED_AT", nullable = false) private OffsetDateTime createdAt;
    public CommunityPostHelpfulEntity(Long postId, Long userId) { id = new CommunityPostHelpfulId(postId, userId); }
    @PrePersist void onCreate() { createdAt = OffsetDateTime.now(ZoneOffset.UTC); }
}
