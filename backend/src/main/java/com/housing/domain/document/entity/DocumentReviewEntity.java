/** 서류 검토 데이터를 DB 테이블에 매핑합니다. */
package com.housing.domain.document.entity;

import jakarta.persistence.*;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import lombok.AccessLevel;
import lombok.Getter;
import lombok.NoArgsConstructor;
import org.hibernate.annotations.ColumnTransformer;

@Entity @Table(name = "DOCUMENT_REVIEWS") @Getter @NoArgsConstructor(access = AccessLevel.PROTECTED)
public class DocumentReviewEntity {
    @Id @GeneratedValue(strategy = GenerationType.IDENTITY) @Column(name = "DOCUMENT_REVIEW_ID") private Long id;
    @Column(name = "USER_ID", nullable = false) private Long userId;
    @Column(name = "ORIGINAL_FILE_NAME", nullable = false, length = 255) private String originalFileName;
    @Column(name = "STORED_FILE_NAME", nullable = false, length = 255) private String storedFileName;
    @Column(name = "FILE_URL", nullable = false, length = 500) private String fileUrl;
    @Column(name = "FILE_TYPE", nullable = false, length = 50) private String fileType;
    @Column(name = "FILE_SIZE", nullable = false) private Long fileSize;
    @Column(name = "REVIEW_STATUS", nullable = false, length = 20) private String reviewStatus;
    @Column(name = "RECOGNITION_RESULT", columnDefinition = "jsonb")
    @ColumnTransformer(read = "recognition_result::text", write = "?::jsonb")
    private String recognitionResult;
    @Column(name = "DOCUMENT_TYPE", nullable = false, length = 40) private String documentType = "UNKNOWN";
    @Column(name = "PREVIOUS_DOCUMENT_ID") private Long previousDocumentId;
    // masked_file은 목록 조회 시 메모리에 적재하지 않고 다운로드 시에만 읽는다.
    @Column(name = "CREATED_AT", nullable = false) private OffsetDateTime createdAt;
    @Column(name = "UPDATED_AT", nullable = false) private OffsetDateTime updatedAt;
    @Column(name = "CLIENT_CONTRACT_ID", length = 100) private String clientContractId;
    public DocumentReviewEntity(Long userId, String originalFileName, String storedFileName,
                                String fileUrl, String fileType, Long fileSize) {
        this.userId = userId;
        this.originalFileName = originalFileName;
        this.storedFileName = storedFileName;
        this.fileUrl = fileUrl;
        this.fileType = fileType;
        this.fileSize = fileSize;
    }
    public void linkContract(String clientContractId) { this.clientContractId = clientContractId; }
    public void updateReview(String status, String summary) {
        this.reviewStatus = status;
        this.recognitionResult = summary;
    }
    public void archive(String type, Long previousId, String result) {
        documentType = type;
        previousDocumentId = previousId;
        updateReview(previousId == null ? "PENDING" : "REVISED", result);
    }
    @PrePersist void onCreate() { OffsetDateTime now = OffsetDateTime.now(ZoneOffset.UTC); reviewStatus = reviewStatus == null ? "PENDING" : reviewStatus; createdAt = now; updatedAt = now; }
    @PreUpdate void onUpdate() { updatedAt = OffsetDateTime.now(ZoneOffset.UTC); }
}
