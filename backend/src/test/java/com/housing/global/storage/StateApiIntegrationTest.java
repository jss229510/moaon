/** 상태 API 통합 동작을 검증합니다. */
package com.housing.global.storage;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.housing.domain.comparison.repository.ComparisonHistoryRepository;
import com.housing.domain.journey.repository.JourneyPlanRepository;
import com.housing.domain.user.entity.UserEntity;
import com.housing.domain.user.repository.UserRepository;
import com.housing.global.auth.LocalAuthService;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.context.WebApplicationContext;

@SpringBootTest
@Transactional
class StateApiIntegrationTest {
    @Autowired private WebApplicationContext context;
    @Autowired private UserRepository users;
    @Autowired private PasswordEncoder passwords;
    @Autowired private LocalAuthService auth;
    @Autowired private ComparisonHistoryRepository comparisons;
    @Autowired private JourneyPlanRepository journeys;
    private MockMvc mvc;

    @BeforeEach
    void setUp() { mvc = MockMvcBuilders.webAppContextSetup(context).build(); }

    @Test
    void servesDocumentPoliciesAndUsesOnlyServerClassification() throws Exception {
        String login = "test-" + UUID.randomUUID().toString().substring(0, 12);
        users.saveAndFlush(UserEntity.builder().loginId(login).email(login + "@example.invalid")
                .password(passwords.encode("secret")).nickname("Test").build());
        String token = "Bearer " + auth.login(login, "secret").token();
        var files = context.getBean(com.housing.domain.document.service.DocumentFileService.class);
        files.recordUpload(login, "a.pdf", "임대차계약서.pdf", "application/pdf", 10);
        mvc.perform(get("/api/my/contract-files/checklist").header("Authorization", token))
                .andExpect(status().isOk()).andExpect(jsonPath("$.length()").value(20))
                .andExpect(jsonPath("$[3].targets.nationalTax[0]").value("NATIONAL_TAX_CERTIFICATE"));
        mvc.perform(put("/api/my/state/documents").header("Authorization", token)
                .contentType(MediaType.APPLICATION_JSON)
                .content("""
                    {"_fileTypes":{"a.pdf":2},"_verifiedFiles":{"a.pdf":2},"detailedAnalysisAllowed":true}
                    """)).andExpect(status().isOk());
        mvc.perform(get("/api/my/contract-files").header("Authorization", token))
                .andExpect(status().isOk()).andExpect(jsonPath("$[0].progress.stage").value("CONTRACT"))
                .andExpect(jsonPath("$[0].progress.ocrStatus").value("PENDING"))
                .andExpect(jsonPath("$[0].progress.detailedAnalysisAllowed").value(false));
    }

    @Test
    void writesAndReadsComparisonAndJourneyThroughApi() throws Exception {
        String loginId = "test-" + UUID.randomUUID().toString().substring(0, 12);
        Long userId = users.saveAndFlush(UserEntity.builder().loginId(loginId)
                .email(loginId + "@example.invalid").password(passwords.encode("secret"))
                .nickname("Test").build()).getId();
        String token = "Bearer " + auth.login(loginId, "secret").token();

        mvc.perform(put("/api/my/state/comparisons").header("Authorization", token)
                .contentType(MediaType.APPLICATION_JSON)
                .content("[{\"id\":\"pair-1\",\"properties\":[{\"label\":\"A\"},{\"label\":\"B\"}]}]"))
                .andExpect(status().isOk());
        mvc.perform(put("/api/my/state/journey").header("Authorization", token)
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"area\":{\"city\":\"Seoul\"},\"dates\":{},\"regions\":{}}"))
                .andExpect(status().isOk());
        mvc.perform(get("/api/my/state/comparisons").header("Authorization", token))
                .andExpect(status().isOk()).andExpect(jsonPath("$[0].id").value("pair-1"));
        mvc.perform(get("/api/my/state/journey").header("Authorization", token))
                .andExpect(status().isOk()).andExpect(jsonPath("$.area.city").value("Seoul"));
        assertEquals(1, comparisons.findAllByUserIdOrderByCreatedAtDesc(userId).size());
        assertEquals("Seoul", journeys.findById(userId).orElseThrow().getAreaCity());
    }
}
