package com.housing.domain.document.enums;

import java.util.Set;

/** 연결 가능한 문서 종류를 정의한다. 실제 준비 여부와 사용자의 공유 동의는 별도로 확인한다. */
public enum ChecklistItemType {
    PROPERTY_REGISTRY(ContractStage.PRE_CONTRACT, "registry", DocumentType.REAL_ESTATE_REGISTER),
    BUILDING_LEDGER(ContractStage.PRE_CONTRACT, "building", DocumentType.BUILDING_REGISTER),
    LANDLORD_ID(ContractStage.PRE_CONTRACT, "landlord", DocumentType.IDENTITY_DOCUMENT),
    TAX_CLEARANCE(ContractStage.PRE_CONTRACT, "tax", DocumentType.NATIONAL_TAX_CERTIFICATE, DocumentType.LOCAL_TAX_CERTIFICATE),
    PRIOR_LEASES(ContractStage.PRE_CONTRACT, "priorLeases", DocumentType.PRIOR_LEASE_RECORD),
    PARTY_ID(ContractStage.CONTRACT, "0", DocumentType.IDENTITY_DOCUMENT),
    LEASE_AGREEMENT(ContractStage.CONTRACT, "2", DocumentType.LEASE_CONTRACT),
    BROKER_DISCLOSURE(ContractStage.CONTRACT, "brokerReport", DocumentType.BROKER_DISCLOSURE_FORM),
    BROKER_GUARANTEE(ContractStage.CONTRACT, "guarantee", DocumentType.BROKER_GUARANTEE_CERTIFICATE),
    DEPOSIT_PAYMENT(ContractStage.CONTRACT, "depositTransfer", DocumentType.TRANSFER_RECEIPT),
    BALANCE_PAYMENT(ContractStage.POST_CONTRACT, "balanceTransfer", DocumentType.TRANSFER_RECEIPT),
    MOVE_IN_CHECK(ContractStage.POST_CONTRACT, "moveIn", DocumentType.MOVE_IN_CONFIRMATION),
    FIXED_DATE_CHECK(ContractStage.POST_CONTRACT, "fixedDate", DocumentType.FIXED_DATE_RECORD, DocumentType.LEASE_CONTRACT),
    LEASE_REPORT(ContractStage.POST_CONTRACT, "leaseReport", DocumentType.LEASE_REPORT_CERTIFICATE),
    RESIDENT_COPY(ContractStage.CUSTOM_POLICY, "1", DocumentType.RESIDENT_REGISTRATION),
    FAMILY_PROOF(ContractStage.CUSTOM_POLICY, "family", DocumentType.FAMILY_CERTIFICATE),
    INCOME_PROOF(ContractStage.CUSTOM_POLICY, "3", DocumentType.INCOME_CERTIFICATE),
    EMPLOYMENT_PROOF(ContractStage.CUSTOM_POLICY, "employment", DocumentType.EMPLOYMENT_CERTIFICATE),
    BANK_COPY(ContractStage.CUSTOM_POLICY, "4", DocumentType.BANK_ACCOUNT_COPY),
    RENT_PAYMENT(ContractStage.CUSTOM_POLICY, "rentTransfer", DocumentType.TRANSFER_RECEIPT);

    private final ContractStage stage;
    private final String legacyId;
    private final Set<DocumentType> types;

    ChecklistItemType(ContractStage stage, String legacyId, DocumentType... types) {
        this.stage = stage;
        this.legacyId = legacyId;
        this.types = Set.of(types);
    }

    public ContractStage stage() { return stage; }
    public String legacyId() { return legacyId; }
    public Set<DocumentType> acceptedTypes() { return types; }

    /** 사용자가 해당 항목에 연결한 증빙만 전달한다. */
    public boolean hasRequiredTypes(Set<DocumentType> linkedTypes) {
        if (this == TAX_CLEARANCE) return linkedTypes.containsAll(types);
        return types.stream().anyMatch(linkedTypes::contains);
    }
}
