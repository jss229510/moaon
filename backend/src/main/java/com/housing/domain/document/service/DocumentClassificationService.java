package com.housing.domain.document.service;

import com.housing.domain.document.dto.DocumentClassificationDto;
import com.housing.domain.document.enums.DocumentType;
import java.util.List;
import org.springframework.stereotype.Service;
import tools.jackson.databind.JsonNode;

/** AI가 문서 내용에서 추출한 분류 결과만 검증한다. 파일명은 입력으로 사용하지 않는다. */
@Service
public class DocumentClassificationService {

    public DocumentClassificationDto classify(JsonNode result) {
        if (result == null || !result.isObject()) {
            return needsReview("서류 분류 결과가 없습니다.");
        }
        // AI의 자유 형식 사유에는 개인정보가 섞일 수 있으므로 안내 문구는 서버에서 정한다.
        JsonNode review = result.path("needsReview");
        if (!review.isBoolean() || review.booleanValue()) {
            return needsReview("서류 종류를 직접 확인해 주세요.");
        }
        return DocumentClassificationDto.fromJson(result);
    }

    private static DocumentClassificationDto needsReview(String reason) {
        return new DocumentClassificationDto(DocumentType.UNKNOWN, null, List.of(), true, reason);
    }
}
