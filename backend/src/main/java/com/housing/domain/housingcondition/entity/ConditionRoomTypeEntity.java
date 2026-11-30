package com.housing.domain.housingcondition.entity;

import jakarta.persistence.EmbeddedId;
import jakarta.persistence.Entity;
import jakarta.persistence.Table;
import lombok.AccessLevel;
import lombok.Getter;
import lombok.NoArgsConstructor;

@Entity
@Table(name = "CONDITION_ROOM_TYPES")
@Getter
@NoArgsConstructor(access = AccessLevel.PROTECTED)
public class ConditionRoomTypeEntity {
    @EmbeddedId private ConditionRoomTypeId id;
    public ConditionRoomTypeEntity(Long conditionId, String roomType) { id = new ConditionRoomTypeId(conditionId, roomType); }
}
