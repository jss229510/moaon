/** 서류 파일 비즈니스 로직을 처리합니다. */
package com.housing.domain.document.service;

import com.housing.domain.document.entity.DocumentReviewEntity;
import com.housing.domain.document.repository.DocumentReviewRepository;
import com.housing.domain.user.repository.UserRepository;
import java.util.List;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import tools.jackson.databind.JsonNode;

@Service
@RequiredArgsConstructor
public class DocumentFileService {
    private final UserRepository users;
    private final DocumentReviewRepository reviews;

    public List<DocumentReviewEntity> listUploads(String loginId) {
        return users.findByLoginId(loginId)
                .map(user -> reviews.findAllByUserIdOrderByCreatedAtDesc(user.getId()))
                .orElseGet(List::of);
    }

    public void recordUpload(String loginId, String fileId, String originalName, String contentType, long size) {
        users.findByLoginId(loginId).ifPresent(user -> reviews.saveAndFlush(new DocumentReviewEntity(
                user.getId(), originalName, fileId, "/api/my/contract-files/" + fileId,
                contentType, size)));
    }

    public void removeRecord(String loginId, String fileId) {
        users.findByLoginId(loginId).flatMap(user -> reviews.findByUserIdAndStoredFileName(user.getId(), fileId))
                .ifPresent(review -> {
                    reviews.delete(review);
                    reviews.flush();
                });
    }

    public void linkContracts(Long userId, JsonNode contracts) {
        if (!contracts.isArray()) return;
        for (JsonNode contract : contracts) {
            String clientId = contract.path("id").asString("");
            String fileId = contract.path("fileId").asString("");
            if (clientId.isBlank() || clientId.length() > 100 || fileId.isBlank()) continue;
            reviews.findByUserIdAndStoredFileName(userId, fileId)
                    .ifPresent(review -> review.linkContract(clientId));
        }
    }
}
