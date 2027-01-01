package com.housing.domain.document.dto;

import com.housing.domain.document.enums.DocumentType;
import java.util.Map;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.ObjectMapper;
import static com.housing.domain.document.dto.ChecklistStatus.State.*;
import static com.housing.domain.document.enums.DocumentType.*;
import static com.housing.domain.document.enums.ReviewStatus.COMPLETED;
import static com.housing.domain.document.enums.ReviewStatus.PENDING;
import static org.junit.jupiter.api.Assertions.*;

class ChecklistStatusTest {
    private final ObjectMapper mapper = new ObjectMapper();

    private DocumentProgress classified(DocumentType type) {
        return new DocumentProgress(null, null, COMPLETED, COMPLETED, type, null, false);
    }

    @Test
    void incompleteAndMismatchedOcrNeverCountAsVerified() {
        var docs = mapper.readTree("""
            {"_fileTypes":{"a":"registry","b":"building","c":2},"_checks":{"2":false},
             "_verifiedFiles":{"a":2},"_manual":{"registry":true}}
            """);
        var result = ChecklistStatus.of(docs, Map.of("a",classified(BUILDING_REGISTER),
                "b",DocumentProgress.of("building", PENDING, null, PENDING),"c",classified(LEASE_CONTRACT)));
        assertEquals(20, result.items().size());
        assertEquals(NEEDS_REVIEW, result.items().get("registry"));
        assertEquals(NEEDS_REVIEW, result.items().get("building"));
        assertEquals(VERIFIED, result.items().get("2"));
        assertEquals(EMPTY, ChecklistStatus.of(docs, Map.of()).items().get("2"));
    }

    @Test
    void taxNeedsBothPartsAndRespectsPreviousManualSelections() {
        var docs = mapper.readTree("""
            {"_fileTypes":{"a":"nationalTax","b":"localTax","c":"nationalTax"}}
            """).asObject();
        var national = classified(NATIONAL_TAX_CERTIFICATE);
        var local = classified(LOCAL_TAX_CERTIFICATE);
        var partial = ChecklistStatus.of(docs, Map.of("a", national, "c", national));
        assertEquals(NEEDS_REVIEW, partial.items().get("tax"));
        assertEquals(EMPTY, partial.taxParts().get("localTax"));
        assertEquals(NEEDS_REVIEW, ChecklistStatus.of(docs, Map.of("a",local,"b",national)).items().get("tax"));
        docs.putObject("_checks").put("localTax",true);
        assertEquals(MANUAL, ChecklistStatus.of(docs, Map.of("a",national)).items().get("tax"));
        assertEquals(VERIFIED, ChecklistStatus.of(docs, Map.of("a",national,"b",local)).items().get("tax"));
        assertEquals(NEEDS_REVIEW, ChecklistStatus.of(docs, Map.of()).items().get("tax"));
        docs.putObject("_checks").put("tax",true);
        assertEquals(MANUAL, ChecklistStatus.of(docs, Map.of()).items().get("tax"));
    }

    @Test
    void onlyExplicitSharingAndManualFixedDateAreAccepted() {
        var docs = mapper.readTree("""
            {"_fileTypes":{"a":[2,"fixedDate"],"b":[0,"landlord"],"c":["rentTransfer","balanceTransfer"]}}
            """).asObject();
        var files = Map.of("a",classified(LEASE_CONTRACT),"b",classified(IDENTITY_DOCUMENT),"c",classified(TRANSFER_RECEIPT));
        var result = ChecklistStatus.of(docs,files).items();
        assertEquals(VERIFIED, result.get("2"));
        assertEquals(NEEDS_REVIEW, result.get("fixedDate"));
        assertEquals(VERIFIED, result.get("0"));
        assertEquals(VERIFIED, result.get("landlord"));
        assertEquals(NEEDS_REVIEW, result.get("rentTransfer"));
        assertEquals(NEEDS_REVIEW, result.get("balanceTransfer"));
        docs.putObject("_checks").put("fixedDate",true);
        assertEquals(MANUAL, ChecklistStatus.of(docs,files).items().get("fixedDate"));
        assertNull(ChecklistStatus.defaultTarget(TRANSFER_RECEIPT));
        assertNull(ChecklistStatus.defaultTarget(IDENTITY_DOCUMENT));
        assertNull(ChecklistStatus.defaultTarget(UNKNOWN));
        assertEquals("1",ChecklistStatus.defaultTarget(RESIDENT_REGISTRATION));
        assertEquals("2",ChecklistStatus.defaultTarget(LEASE_CONTRACT));
    }
}
