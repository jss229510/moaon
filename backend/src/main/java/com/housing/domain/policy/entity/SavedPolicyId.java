/** 저장된 정책 레코드의 식별자를 정의합니다. */
package com.housing.domain.policy.entity;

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
public class SavedPolicyId implements Serializable {
    @Column(name = "USER_ID") private Long userId;
    @Column(name = "POLICY_ID") private Long policyId;
}
