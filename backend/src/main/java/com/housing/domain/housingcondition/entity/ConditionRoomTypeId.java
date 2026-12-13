/** 조건 방 유형 레코드의 식별자를 정의합니다. */
package com.housing.domain.housingcondition.entity;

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
public class ConditionRoomTypeId implements Serializable {
    @Column(name = "CONDITION_ID") private Long conditionId;
    @Column(name = "ROOM_TYPE", length = 30) private String roomType;
}
