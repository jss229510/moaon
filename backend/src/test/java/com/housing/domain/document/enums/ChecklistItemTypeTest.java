package com.housing.domain.document.enums;

import static org.junit.jupiter.api.Assertions.*;

import java.util.Arrays;
import java.util.Set;
import org.junit.jupiter.api.Test;

class ChecklistItemTypeTest {
    @Test
    void keepsTwentyItemsAndAllDocumentTypes() {
        var items = Arrays.asList(ChecklistItemType.values());
        assertEquals(20, items.size());
        assertEquals(20, items.stream().map(ChecklistItemType::legacyId).distinct().count());
        assertArrayEquals(new long[]{5, 5, 4, 6}, Arrays.stream(ContractStage.values())
                .mapToLong(stage -> items.stream().filter(item -> item.stage() == stage).count()).toArray());
        for (var type : DocumentType.values()) {
            assertEquals(type != DocumentType.UNKNOWN, items.stream().anyMatch(i -> i.acceptedTypes().contains(type)));
        }
    }

    @Test
    void requiresBothKindsOfTaxCertificates() {
        var tax = ChecklistItemType.TAX_CLEARANCE;
        var national = DocumentType.NATIONAL_TAX_CERTIFICATE;
        var local = DocumentType.LOCAL_TAX_CERTIFICATE;
        assertFalse(tax.hasRequiredTypes(Set.of(national)));
        assertFalse(tax.hasRequiredTypes(Set.of(local)));
        assertTrue(tax.hasRequiredTypes(Set.of(national, local)));
        assertEquals(DocumentType.UNKNOWN, DocumentType.fromDocumentName("납세증명서"));
    }
}
