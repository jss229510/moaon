package com.housing.domain.document.enums;

import static org.junit.jupiter.api.Assertions.assertEquals;

import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.EnumSource;
import org.junit.jupiter.params.provider.NullAndEmptySource;
import org.junit.jupiter.params.provider.ValueSource;

class DocumentTypeTest {
    @ParameterizedTest
    @EnumSource(DocumentType.class)
    void recognizesStandardCodesAndChecklistNames(DocumentType type) {
        assertEquals(type, DocumentType.fromCode(" " + type.name() + " "));
        assertEquals(type, DocumentType.fromDocumentName(type.checklistName()));
    }

    @ParameterizedTest
    @NullAndEmptySource
    @ValueSource(strings = {" ", "임대차계약서", "lease_contract", "LEASE_CONTRACT.pdf", "OTHER"})
    void doesNotGuessFromNonstandardCodes(String code) {
        assertEquals(DocumentType.UNKNOWN, DocumentType.fromCode(code));
    }

    @ParameterizedTest
    @CsvSource({
            "신분 확인 서류, IDENTITY_DOCUMENT",
            "주민등록증, IDENTITY_DOCUMENT",
            "운전면허증, IDENTITY_DOCUMENT",
            "여권, IDENTITY_DOCUMENT",
            "주민등록등본, RESIDENT_REGISTRATION",
            "주민등록표 등본, RESIDENT_REGISTRATION",
            "임대차계약서, LEASE_CONTRACT",
            "주택임대차계약서, LEASE_CONTRACT",
            "소득 증빙 서류, INCOME_CERTIFICATE",
            "소득금액증명원, INCOME_CERTIFICATE",
            "원천징수영수증, INCOME_CERTIFICATE",
            "통장 사본, BANK_ACCOUNT_COPY",
            "계좌사본, BANK_ACCOUNT_COPY"
    })
    void matchesNamesAcceptedByTheDocumentChecklist(String name, DocumentType expected) {
        assertEquals(expected, DocumentType.fromDocumentName(name));
    }

    @ParameterizedTest
    @ValueSource(strings = {"  주택 임대차 계약서  ", "주택\n임대차\t계약서", "주택\u00a0임대차\u3000계약서"})
    void ignoresWhitespaceInRecognizedNames(String name) {
        assertEquals(DocumentType.LEASE_CONTRACT, DocumentType.fromDocumentName(name));
    }

    @ParameterizedTest
    @NullAndEmptySource
    @ValueSource(strings = {"  ", "계약서", "매매계약서", "임대차계약서.pdf", "주택임대차계약서 작성 예시", "주민등록초본"})
    void leavesMissingOrAmbiguousNamesUnclassified(String name) {
        assertEquals(DocumentType.UNKNOWN, DocumentType.fromDocumentName(name));
    }
}
