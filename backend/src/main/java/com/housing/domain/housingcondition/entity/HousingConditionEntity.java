/** 주거 조건 데이터를 DB 테이블에 매핑합니다. */
package com.housing.domain.housingcondition.entity;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.PrePersist;
import jakarta.persistence.PreUpdate;
import jakarta.persistence.Table;
import java.time.OffsetDateTime;
import java.time.LocalDate;
import java.time.ZoneOffset;
import lombok.AccessLevel;
import lombok.Builder;
import lombok.Getter;
import lombok.NoArgsConstructor;

@Entity
@Table(name = "HOUSING_CONDITIONS")
@Getter
@NoArgsConstructor(access = AccessLevel.PROTECTED)
public class HousingConditionEntity {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    @Column(name = "CONDITION_ID")
    private Long id;

    @Column(name = "USER_ID", nullable = false)
    private Long userId;

    @Column(name = "HOUSEHOLD_TYPE", length = 30)
    private String householdType;

    @Column(name = "DESIRED_AREA", length = 100)
    private String desiredArea;

    @Column(name = "WORK_LOCATION", length = 100)
    private String workLocation;

    @Column(name = "DEPOSIT_BUDGET")
    private Long depositBudget;

    @Column(name = "MONTHLY_RENT_BUDGET")
    private Long monthlyRentBudget;

    @Column(name = "MAX_COMMUTE_MINUTES")
    private Integer maxCommuteMinutes;

    @Column(name = "HOUSING_TYPE", length = 30)
    private String housingType;

    @Column(name = "PRIORITY_CONDITIONS", length = 500)
    private String priorityConditions;

    @Column(name = "DEAL_TYPE", nullable = false, length = 20)
    private String dealType;

    @Column(name = "IS_ACTIVE", nullable = false)
    private Boolean active;

    @Column(name = "CREATED_AT", nullable = false)
    private OffsetDateTime createdAt;

    @Column(name = "UPDATED_AT", nullable = false)
    private OffsetDateTime updatedAt;

    @Column(name = "BIRTH_DATE") private LocalDate birthDate;
    @Column(name = "CURRENT_SIDO", length = 30) private String currentSido;
    @Column(name = "CURRENT_SIGUNGU", length = 50) private String currentSigungu;
    @Column(name = "INCOME_AMOUNT") private Long incomeAmount;
    @Column(name = "INCOME_BASIS", length = 20) private String incomeBasis;
    @Column(name = "MONTHLY_EXPENSE_TOTAL") private Long monthlyExpenseTotal;
    @Column(name = "LIVES_APART", length = 20) private String livesApart;
    @Column(name = "HOMELESS", length = 20) private String homeless;
    @Column(name = "OPTIONAL_CONSENT_AT") private OffsetDateTime optionalConsentAt;

    @Builder
    private HousingConditionEntity(Long userId, String householdType, String desiredArea, String workLocation,
                                   Long depositBudget, Long monthlyRentBudget, Integer maxCommuteMinutes,
                                   String housingType, String priorityConditions, String dealType) {
        this.userId = userId;
        this.householdType = householdType;
        this.desiredArea = desiredArea;
        this.workLocation = workLocation;
        this.depositBudget = depositBudget;
        this.monthlyRentBudget = monthlyRentBudget;
        this.maxCommuteMinutes = maxCommuteMinutes;
        this.housingType = housingType;
        this.priorityConditions = priorityConditions;
        this.dealType = dealType == null ? "MONTHLY" : dealType;
        this.active = true;
    }

    public void deactivate() {
        active = false;
    }

    public void updateFromOnboarding(String desiredArea, String workLocation, Long depositBudget,
                                     Long monthlyRentBudget, Integer maxCommuteMinutes, String housingType,
                                     String dealType, LocalDate birthDate, String currentSido, String currentSigungu,
                                     Long incomeAmount, String incomeBasis, Long monthlyExpenseTotal,
                                     String livesApart, String homeless, OffsetDateTime optionalConsentAt) {
        this.desiredArea = desiredArea;
        this.workLocation = workLocation;
        this.depositBudget = depositBudget;
        this.monthlyRentBudget = monthlyRentBudget;
        this.maxCommuteMinutes = maxCommuteMinutes;
        this.housingType = housingType;
        this.dealType = dealType;
        this.birthDate = birthDate;
        this.currentSido = currentSido;
        this.currentSigungu = currentSigungu;
        this.incomeAmount = incomeAmount;
        this.incomeBasis = incomeBasis;
        this.monthlyExpenseTotal = monthlyExpenseTotal;
        this.livesApart = livesApart;
        this.homeless = homeless;
        this.optionalConsentAt = optionalConsentAt;
    }

    @PrePersist
    void onCreate() {
        OffsetDateTime now = OffsetDateTime.now(ZoneOffset.UTC);
        createdAt = now;
        updatedAt = now;
    }

    @PreUpdate
    void onUpdate() {
        updatedAt = OffsetDateTime.now(ZoneOffset.UTC);
    }
}
