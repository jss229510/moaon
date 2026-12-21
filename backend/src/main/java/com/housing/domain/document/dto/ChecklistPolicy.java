package com.housing.domain.document.dto;

import com.housing.domain.document.enums.ChecklistItemType;
import com.housing.domain.document.enums.ContractStage;
import com.housing.domain.document.enums.DocumentType;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.stream.Collectors;

/** 화면의 연결 대상, OCR 수집 범위 및 마스킹 기준. 값 대신 필드명만 제공한다. */
public record ChecklistPolicy(
        String itemId, ContractStage stage, Map<String, Set<DocumentType>> targets,
        Map<DocumentType, Set<String>> evidence, boolean ocrEnabled, boolean detailedAnalysis,
        List<String> fields, Set<String> maskFields, Set<String> shareTargets, boolean confirmationRequired
) {
    public static ChecklistPolicy of(ChecklistItemType item) {
        var targets = item == ChecklistItemType.TAX_CLEARANCE
                ? Map.of("nationalTax", Set.of(DocumentType.NATIONAL_TAX_CERTIFICATE),
                         "localTax", Set.of(DocumentType.LOCAL_TAX_CERTIFICATE))
                : Map.of(item.legacyId(), item.acceptedTypes());
        var evidence = item.acceptedTypes().stream()
                .collect(Collectors.toUnmodifiableMap(type -> type, DocumentType::evidenceLabels));
        var fields = switch (item) {
            case PROPERTY_REGISTRY -> List.of("주소", "소유자", "권리 항목", "채권최고액");
            case BUILDING_LEDGER -> List.of("소재지", "용도", "위반 표시");
            case LANDLORD_ID, PARTY_ID -> List.of("성명", "발급기관", "발급일자");
            case TAX_CLEARANCE -> List.of("세목", "납세자", "유효기간");
            case PRIOR_LEASES -> List.of("확정일자", "보증금", "기준일");
            case LEASE_AGREEMENT -> List.of("주소", "임대인", "임차인", "보증금", "월세", "관리비",
                    "계약기간", "추가 고정비", "변동비", "일회성 비용", "특약 원문");
            case BROKER_DISCLOSURE -> List.of("주소", "중개사", "설명 항목");
            case BROKER_GUARANTEE -> List.of("중개사", "공제기간", "공제금액");
            case DEPOSIT_PAYMENT, BALANCE_PAYMENT, RENT_PAYMENT -> List.of("이체금액", "수취인", "거래일시", "이체결과");
            case MOVE_IN_CHECK -> List.of("처리 상태", "처리일", "전입 주소");
            case FIXED_DATE_CHECK -> List.of("부여일", "부여번호");
            case LEASE_REPORT -> List.of("신고번호", "신고일", "계약기간");
            case RESIDENT_COPY -> List.of("발급일", "주소", "세대 정보");
            case FAMILY_PROOF -> List.of("발급일", "가족관계");
            case INCOME_PROOF -> List.of("귀속연도", "소득금액");
            case EMPLOYMENT_PROOF -> List.of("사업장", "재직기간");
            case BANK_COPY -> List.of("은행", "예금주", "계좌번호");
        };
        var masks = new java.util.HashSet<>(Set.of("주민등록번호", "전화번호", "계좌번호", "성명"));
        switch (item) {
            case LANDLORD_ID, PARTY_ID -> masks.addAll(Set.of("신분증 번호", "사진"));
            case LEASE_AGREEMENT, BROKER_DISCLOSURE -> masks.addAll(Set.of("서명", "인감", "상세 주소"));
            case PROPERTY_REGISTRY, BUILDING_LEDGER, MOVE_IN_CHECK, RESIDENT_COPY -> masks.add("상세 주소");
            case FAMILY_PROOF -> masks.add("가족 정보");
            case INCOME_PROOF -> masks.add("소득금액");
            case EMPLOYMENT_PROOF -> masks.add("사업장");
            case TAX_CLEARANCE -> masks.add("납세자 번호");
            case DEPOSIT_PAYMENT, BALANCE_PAYMENT, RENT_PAYMENT, BANK_COPY -> masks.add("거래 메모");
            default -> { }
        }
        boolean confirmation = switch (item) {
            case LANDLORD_ID, PARTY_ID, FIXED_DATE_CHECK, DEPOSIT_PAYMENT, BALANCE_PAYMENT, RENT_PAYMENT -> true;
            default -> false;
        };
        return new ChecklistPolicy(item.legacyId(), item.stage(), targets, evidence, true,
                item.allowsDetailedAnalysis(), fields, Set.copyOf(masks), item.shareTargets(), confirmation);
    }
}
