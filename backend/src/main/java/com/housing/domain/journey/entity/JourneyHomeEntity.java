/** 이사 여정 집 데이터를 DB 테이블에 매핑합니다. */
package com.housing.domain.journey.entity;

import jakarta.persistence.*;
import java.math.BigDecimal;
import lombok.AccessLevel;
import lombok.Getter;
import lombok.NoArgsConstructor;

@Entity @Table(name = "JOURNEY_HOMES") @Getter @NoArgsConstructor(access = AccessLevel.PROTECTED)
public class JourneyHomeEntity {
    @Id @GeneratedValue(strategy = GenerationType.IDENTITY) @Column(name = "JOURNEY_HOME_ID") private Long id;
    @Column(name = "JOURNEY_REGION_ID", nullable = false) private Long journeyRegionId;
    @Column(name = "CLIENT_HOME_ID", nullable = false, length = 100) private String clientHomeId;
    @Column(name = "TITLE", nullable = false, length = 200) private String title;
    @Column(name = "URL", length = 500) private String url;
    @Column(name = "SOURCE") private String source;
    @Column(name = "ADDRESS", length = 255) private String address;
    @Column(name = "DEPOSIT", precision = 14, scale = 2) private BigDecimal deposit;
    @Column(name = "RENT", precision = 14, scale = 2) private BigDecimal rent;
    @Column(name = "MAINTENANCE", precision = 14, scale = 2) private BigDecimal maintenance;
    @Column(name = "BROKER_FEE", precision = 14, scale = 2) private BigDecimal brokerFee;
    @Column(name = "MOVING_COST", precision = 14, scale = 2) private BigDecimal movingCost;
    @Column(name = "STATION_NAME", length = 100) private String stationName;
    @Column(name = "STATION_MINUTES") private Integer stationMinutes;
    @Column(name = "AREA", precision = 10, scale = 2) private BigDecimal area;
    @Column(name = "AVAILABLE_TEXT", length = 50) private String availableText;
    @Column(name = "QUESTION") private String question;
    @Column(name = "CONTRACT_REF", length = 100) private String contractRef;
    @Column(name = "DISPLAY_ORDER", nullable = false) private Short displayOrder;
    @Column(name = "IS_SELECTED", nullable = false) private Boolean selected;

    public JourneyHomeEntity(Long journeyRegionId, String clientHomeId, String title, short displayOrder,
                             boolean selected) {
        this.journeyRegionId = journeyRegionId;
        this.clientHomeId = clientHomeId;
        this.title = title;
        this.displayOrder = displayOrder;
        this.selected = selected;
    }

    public void setDetails(String url, String source, String address, BigDecimal deposit, BigDecimal rent,
                           BigDecimal maintenance, BigDecimal brokerFee, BigDecimal movingCost,
                           String stationName, Integer stationMinutes, BigDecimal area,
                           String availableText, String question, String contractRef) {
        this.url = url; this.source = source; this.address = address; this.deposit = deposit; this.rent = rent;
        this.maintenance = maintenance; this.brokerFee = brokerFee; this.movingCost = movingCost;
        this.stationName = stationName; this.stationMinutes = stationMinutes; this.area = area;
        this.availableText = availableText; this.question = question; this.contractRef = contractRef;
    }
}
