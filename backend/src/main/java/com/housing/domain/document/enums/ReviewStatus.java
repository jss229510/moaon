package com.housing.domain.document.enums;

/** 서류 분석 상태. 각 상수 이름은 document_reviews.review_status에 저장할 문자열이다. */
public enum ReviewStatus {
    PENDING,
    PROCESSING,
    COMPLETED,
    FAILED,
    REVISION_REQUESTED,
    REVISED,
    NEEDS_REVIEW
}
