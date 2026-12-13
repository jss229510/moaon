/** 회원 상태 데이터를 DB 테이블에 매핑합니다. */
package com.housing.global.storage;

import jakarta.persistence.Column;
import jakarta.persistence.EmbeddedId;
import jakarta.persistence.Entity;
import jakarta.persistence.PrePersist;
import jakarta.persistence.PreUpdate;
import jakarta.persistence.Table;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import lombok.AccessLevel;
import lombok.Getter;
import lombok.NoArgsConstructor;
import org.hibernate.annotations.ColumnTransformer;

@Entity
@Table(name = "user_states")
@Getter
@NoArgsConstructor(access = AccessLevel.PROTECTED)
public class UserStateEntity {
    @EmbeddedId
    private UserStateId id;

    @Column(name = "value", nullable = false, columnDefinition = "jsonb")
    @ColumnTransformer(read = "value::text", write = "?::jsonb")
    private String value;

    @Column(name = "updated_at", nullable = false)
    private OffsetDateTime updatedAt;

    public UserStateEntity(Long userId, String key, String json) {
        id = new UserStateId(userId, key);
        value = json;
    }

    public void changeValue(String json) {
        value = json;
    }

    @PrePersist
    @PreUpdate
    void touch() {
        updatedAt = OffsetDateTime.now(ZoneOffset.UTC);
    }
}
