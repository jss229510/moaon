/** 문의 상태를 동기화합니다. */
package com.housing.domain.inquiry.service;

import com.housing.domain.inquiry.entity.InquiryEntity;
import com.housing.domain.inquiry.repository.InquiryRepository;
import java.util.HashSet;
import java.util.Set;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.JsonNode;

@Service
@RequiredArgsConstructor
public class InquiryStateSyncService {
    private final InquiryRepository inquiries;

    public void saveNew(Long userId, JsonNode previous, JsonNode incoming) {
        if (!incoming.isArray()) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "inquiries must be an array");
        Set<String> existingIds = new HashSet<>();
        if (previous != null && previous.isArray()) {
            previous.forEach(item -> existingIds.add(item.path("id").asString("")));
        }
        for (JsonNode item : incoming) {
            String id = item.path("id").asString("");
            if (id.isBlank() || existingIds.contains(id) || inquiries.existsByUserIdAndClientInquiryId(userId, id)) continue;
            String type = item.path("category").asString("").strip();
            String content = item.path("content").asString("").strip();
            if (id.length() > 100 || type.isEmpty() || type.length() > 30 || content.isEmpty()) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid inquiry");
            }
            inquiries.save(new InquiryEntity(userId, type, content, id));
            existingIds.add(id);
        }
    }
}
