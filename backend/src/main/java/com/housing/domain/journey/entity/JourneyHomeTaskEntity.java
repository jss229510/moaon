/** 이사 여정 집 할 일 데이터를 DB 테이블에 매핑합니다. */
package com.housing.domain.journey.entity;

import jakarta.persistence.*;
import lombok.AccessLevel;
import lombok.Getter;
import lombok.NoArgsConstructor;

@Entity @Table(name = "JOURNEY_HOME_TASKS") @Getter @NoArgsConstructor(access = AccessLevel.PROTECTED)
public class JourneyHomeTaskEntity {
    @Id @GeneratedValue(strategy = GenerationType.IDENTITY) @Column(name = "TASK_ID") private Long id;
    @Column(name = "JOURNEY_HOME_ID", nullable = false) private Long journeyHomeId;
    @Column(name = "TASK_LABEL", nullable = false, length = 300) private String taskLabel;
    @Column(name = "IS_COMPLETED", nullable = false) private Boolean completed;
    public JourneyHomeTaskEntity(Long journeyHomeId, String taskLabel) {
        this.journeyHomeId = journeyHomeId; this.taskLabel = taskLabel; this.completed = true;
    }
}
