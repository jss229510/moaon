/** 비교 항목 데이터를 DB 테이블에 매핑합니다. */
package com.housing.domain.comparison.entity;

import jakarta.persistence.*;
import java.math.BigDecimal;
import lombok.AccessLevel;
import lombok.Getter;
import lombok.NoArgsConstructor;

@Entity @Table(name = "COMPARISON_ITEMS") @Getter @NoArgsConstructor(access = AccessLevel.PROTECTED)
public class ComparisonItemEntity {
    @Id @GeneratedValue(strategy = GenerationType.IDENTITY) @Column(name = "COMPARISON_ITEM_ID") private Long id;
    @Column(name = "COMPARISON_ID", nullable = false) private Long comparisonId;
    @Column(name = "DISPLAY_ORDER", nullable = false) private Short displayOrder;
    @Column(name = "LABEL", nullable = false, length = 200) private String label;
    @Column(name = "TITLE", length = 200) private String title;
    @Column(name = "LOCATION", length = 200) private String location;
    @Column(name = "RENT", precision = 14, scale = 2) private BigDecimal rent;
    @Column(name = "MAINTENANCE", precision = 14, scale = 2) private BigDecimal maintenance;
    @Column(name = "AREA", precision = 10, scale = 2) private BigDecimal area;
    @Column(name = "SCORE", precision = 8, scale = 2) private BigDecimal score;

    public ComparisonItemEntity(Long comparisonId, short displayOrder, String label, String title, String location,
                                BigDecimal rent, BigDecimal maintenance, BigDecimal area, BigDecimal score) {
        this.comparisonId = comparisonId;
        this.displayOrder = displayOrder;
        this.label = label;
        this.title = title;
        this.location = location;
        this.rent = rent;
        this.maintenance = maintenance;
        this.area = area;
        this.score = score;
    }
}
