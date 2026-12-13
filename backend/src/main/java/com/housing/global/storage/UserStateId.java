/** 회원 상태 레코드의 식별자를 정의합니다. */
package com.housing.global.storage;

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
public class UserStateId implements Serializable {
    @Column(name = "user_id", nullable = false)
    private Long userId;

    @Column(name = "state_key", nullable = false, length = 40)
    private String stateKey;
}
