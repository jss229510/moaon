/** 커뮤니티 게시글 도움돼요 레코드의 식별자를 정의합니다. */
package com.housing.domain.community.entity;

import jakarta.persistence.Column;
import jakarta.persistence.Embeddable;
import java.io.Serializable;
import lombok.AccessLevel;
import lombok.AllArgsConstructor;
import lombok.EqualsAndHashCode;
import lombok.Getter;
import lombok.NoArgsConstructor;

@Embeddable
@Getter
@EqualsAndHashCode
@NoArgsConstructor(access = AccessLevel.PROTECTED)
@AllArgsConstructor
public class CommunityPostHelpfulId implements Serializable {
    @Column(name = "POST_ID") private Long postId;
    @Column(name = "USER_ID") private Long userId;
}
