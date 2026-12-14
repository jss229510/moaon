/** 문의 상태 동기화 서비스 동작을 검증합니다. */
package com.housing.domain.inquiry.service;

import static org.junit.jupiter.api.Assertions.assertEquals;

import com.housing.domain.inquiry.repository.InquiryRepository;
import com.housing.domain.user.entity.UserEntity;
import com.housing.domain.user.repository.UserRepository;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.ObjectMapper;

@SpringBootTest
@Transactional
class InquiryStateSyncServiceTest {
    @Autowired private UserRepository users;
    @Autowired private InquiryRepository inquiries;
    @Autowired private InquiryStateSyncService sync;
    @Autowired private ObjectMapper json;

    @Test
    void persistsOnlyNewInquiry() {
        String id = "test-" + UUID.randomUUID().toString().substring(0, 12);
        Long userId = users.saveAndFlush(UserEntity.builder()
                .loginId(id).email(id + "@example.invalid")
                .password("unused").nickname("Test").build()).getId();
        var previous = json.readTree("[{\"id\":\"old\",\"category\":\"general\",\"content\":\"old text\"}]");
        var incoming = json.readTree("[{\"id\":\"new\",\"category\":\"general\",\"content\":\"new text\"},{\"id\":\"old\",\"category\":\"general\",\"content\":\"old text\"}]");

        sync.saveNew(userId, previous, incoming);
        assertEquals(1, inquiries.findAllByUserIdOrderByCreatedAtDesc(userId).size());
        assertEquals("new text", inquiries.findAllByUserIdOrderByCreatedAtDesc(userId).get(0).getContent());
    }
}
