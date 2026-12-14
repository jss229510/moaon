package com.housing.domain.document.enums;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.housing.domain.document.entity.DocumentReviewEntity;
import jakarta.persistence.Column;
import org.junit.jupiter.api.Test;
import org.springframework.test.util.ReflectionTestUtils;

class ReviewStatusTest {
    @Test
    void matchesDefaultStatusOfNewUploads() {
        var upload = new DocumentReviewEntity(1L, "계약서.pdf", "test.pdf", "/test.pdf", "application/pdf", 100L);
        ReflectionTestUtils.invokeMethod(upload, "onCreate");

        assertEquals(ReviewStatus.PENDING.name(), upload.getReviewStatus());
    }

    @Test
    void allStatusCodesFitTheExistingColumn() throws NoSuchFieldException {
        var column = DocumentReviewEntity.class.getDeclaredField("reviewStatus").getAnnotation(Column.class);
        for (ReviewStatus status : ReviewStatus.values()) {
            assertTrue(status.name().length() <= column.length(), status.name());
        }
    }
}
