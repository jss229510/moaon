package com.housing.domain.document.enums;

import java.util.Set;

/** 서류 준비 체크리스트가 지원하는 분석 결과 분류. */
public enum DocumentType {
    IDENTITY_DOCUMENT("신분 확인 서류", "주민등록증", "운전면허증", "여권", "발급기관", "발급일자"),
    RESIDENT_REGISTRATION("주민등록등본", "세대주", "세대원", "세대주와의 관계", "세대 구성 정보", "전입일"),
    LEASE_CONTRACT("임대차계약서", "임대인", "임차인", "임대인 및 임차인 정보", "보증금", "차임",
            "보증금 및 차임 항목", "임대차 기간", "특약사항"),
    INCOME_CERTIFICATE("소득 증빙 서류", "귀속연도", "소득금액", "지급총액", "원천징수세액"),
    BANK_ACCOUNT_COPY("통장 사본", "예금주", "계좌번호", "은행명"),
    REAL_ESTATE_REGISTER("등기부등본", "표제부", "갑구", "을구", "채권최고액"),
    BUILDING_REGISTER("건축물대장", "대지위치", "주용도", "건축면적"),
    NATIONAL_TAX_CERTIFICATE("국세 납세증명서", "국세", "세무서장", "증명서의 유효기간"),
    LOCAL_TAX_CERTIFICATE("지방세 납세증명서", "지방세", "지방자치단체", "증명서의 유효기간"),
    PRIOR_LEASE_RECORD("선순위 임대차 정보", "임대차 정보제공", "확정일자", "보증금"),
    BROKER_DISCLOSURE_FORM("중개대상물 확인·설명서", "대상물 기본사항", "개업공인중개사"),
    BROKER_GUARANTEE_CERTIFICATE("공제증서", "공제가입자", "공제기간", "공제금액"),
    TRANSFER_RECEIPT("이체확인증", "이체금액", "수취인", "거래일시", "이체결과"),
    MOVE_IN_CONFIRMATION("전입신고 완료 확인", "전입신고", "처리상태", "처리일"),
    FIXED_DATE_RECORD("확정일자 확인", "확정일자", "부여일", "부여번호"),
    LEASE_REPORT_CERTIFICATE("임대차 신고필증", "신고번호", "신고일", "계약기간"),
    FAMILY_CERTIFICATE("가족관계증명서", "가족사항", "본인", "등록기준지"),
    EMPLOYMENT_CERTIFICATE("재직 증빙 서류", "사업장", "재직기간", "재직증명서"),
    UNKNOWN(null);

    private final String checklistName;
    private final Set<String> evidenceLabels;

    DocumentType(String checklistName, String... evidenceLabels) {
        this.checklistName = checklistName;
        this.evidenceLabels = Set.of(evidenceLabels);
    }

    public String checklistName() {
        return checklistName;
    }

    public Set<String> evidenceLabels() { return evidenceLabels; }

    /** 실제 개인정보가 포함될 수 있는 원문 대신 서류별 항목명만 허용한다. */
    public boolean acceptsEvidence(String label) {
        return label != null && evidenceLabels.contains(label);
    }

    /** 알 수 없는 코드를 파일명이나 문서 제목으로 추정하지 않는다. */
    public static DocumentType fromCode(String code) {
        if (code == null) return UNKNOWN;
        String normalized = code.strip();
        for (DocumentType type : values()) {
            if (type.name().equals(normalized)) return type;
        }
        return UNKNOWN;
    }

    /**
     * 파일명이나 원문 일부를 서류명으로 오인하지 않도록 공백 제거 후 전체 이름을 대조한다.
     */
    public static DocumentType fromDocumentName(String documentName) {
        if (documentName == null) return UNKNOWN;

        String name = documentName.replaceAll("[\\s\\p{Z}\\uFEFF]+", "");
        for (DocumentType type : values()) {
            if (type.checklistName != null && type.checklistName.replace(" ", "").equals(name)) return type;
        }
        return switch (name) {
            case "등기사항전부증명서" -> REAL_ESTATE_REGISTER;
            case "재직증명서" -> EMPLOYMENT_CERTIFICATE;
            case "주택임대차계약신고필증" -> LEASE_REPORT_CERTIFICATE;
            case "계약금이체확인증", "잔금이체확인증", "월세이체확인증" -> TRANSFER_RECEIPT;
            case "신분확인서류", "주민등록증", "운전면허증", "여권" -> IDENTITY_DOCUMENT;
            case "주민등록등본", "주민등록표등본" -> RESIDENT_REGISTRATION;
            case "임대차계약서", "주택임대차계약서" -> LEASE_CONTRACT;
            case "소득증빙서류", "소득금액증명원", "원천징수영수증" -> INCOME_CERTIFICATE;
            case "통장사본", "계좌사본" -> BANK_ACCOUNT_COPY;
            default -> UNKNOWN;
        };
    }
}
