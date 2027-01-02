/** 실제 저장소와 보안 설정을 거친 알림 조회·읽음 처리를 확인합니다. 모든 데이터는 테스트가 끝나면 되돌립니다. */
package com.housing.domain.notification.inbox;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.housing.domain.document.entity.DocumentReviewEntity;
import com.housing.domain.document.enums.ReviewStatus;
import com.housing.domain.document.repository.DocumentReviewRepository;
import com.housing.domain.document.service.DocumentFileService;
import com.housing.domain.user.entity.UserEntity;
import com.housing.domain.user.repository.UserRepository;
import com.housing.global.auth.LocalAuthService;
import com.housing.global.storage.UserStateRepository;
import jakarta.persistence.EntityManager;
import jakarta.servlet.Filter;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.context.WebApplicationContext;
import tools.jackson.databind.json.JsonMapper;

@SpringBootTest
@Transactional
class NotificationInboxIntegrationTest {
    private static final String PATH = "/api/my/notifications";
    @Autowired private WebApplicationContext context;
    @Autowired private UserRepository users;
    @Autowired private UserStateRepository states;
    @Autowired private DocumentReviewRepository reviews;
    @Autowired private DocumentFileService files;
    @Autowired private PasswordEncoder passwords;
    @Autowired private LocalAuthService auth;
    @Autowired private JdbcTemplate jdbc;
    @Autowired private EntityManager entityManager;
    private final LocalDate today = LocalDate.now(ZoneId.of("Asia/Seoul"));
    private MockMvc mvc;

    private record Account(Long id, String login, String token) {}

    @BeforeEach
    void setUp() {
        mvc = MockMvcBuilders.webAppContextSetup(context)
                .addFilters(context.getBean("springSecurityFilterChain", Filter.class)).build();
    }

    private Account account() {
        String login = "test-" + UUID.randomUUID().toString().substring(0, 12);
        Long id = users.saveAndFlush(UserEntity.builder().loginId(login).email(login + "@example.invalid")
                .password(passwords.encode("secret")).nickname("Test").build()).getId();
        return new Account(id, login, "Bearer " + auth.login(login, "secret").token());
    }

    private ResultActions list(Account account) throws Exception {
        entityManager.flush();
        entityManager.clear();
        return mvc.perform(get(PATH).servletPath(PATH).header("Authorization", account.token())).andExpect(status().isOk());
    }

    private void saveMove(Account account, LocalDate date) {
        states.save(account.id(), "journey", "{\"dates\":{\"move\":\"" + date + "\"}}");
    }

    private void policy(String source, String externalId, String payload) {
        jdbc.update("""
                INSERT INTO public.housing_policies (title, organization, policy_type, eligibility_summary, source_code,
                    external_policy_id, raw_payload) VALUES ('t', 'o', 'p', 'e', ?, ?, ?::jsonb)
                """, source, externalId, payload);
    }

    @Test
    void requiresLogin() throws Exception {
        mvc.perform(get(PATH).servletPath(PATH)).andExpect(status().isUnauthorized());
        mvc.perform(post(PATH + "/read").servletPath(PATH + "/read").contentType(MediaType.APPLICATION_JSON).content("{\"ids\":[]}"))
                .andExpect(status().isUnauthorized());
    }

    @Test
    void newAccountHasNoNotifications() throws Exception {
        list(account()).andExpect(jsonPath("$.items.length()").value(0));
    }

    @Test
    void remembersReadItemsPerAccount() throws Exception {
        Account first = account();
        Account second = account();
        saveMove(first, today.plusDays(1));
        saveMove(second, today.plusDays(1));
        String id = "schedule:move:" + today.plusDays(1) + ":tomorrow";
        list(first).andExpect(jsonPath("$.items[0].id").value(id)).andExpect(jsonPath("$.items[0].read").value(false));

        mvc.perform(post(PATH + "/read").servletPath(PATH + "/read").header("Authorization", first.token()).contentType(MediaType.APPLICATION_JSON)
                .content("{\"ids\":[\"" + id + "\",\"made-up\"]}"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items[0].read").value(true));
        list(first).andExpect(jsonPath("$.items[0].read").value(true));
        list(second).andExpect(jsonPath("$.items[0].read").value(false));
        // 보이지 않는 알림의 ID는 저장하지 않습니다.
        assertEquals("[\"" + id + "\"]", states.find(first.id(), NotificationInboxService.READ_KEY).orElseThrow().replace(" ", ""));
    }

    @Test
    void readsSavedPolicyDeadlinesFromBothSources() throws Exception {
        Account account = account();
        String key = UUID.randomUUID().toString();
        var compact = DateTimeFormatter.BASIC_ISO_DATE;
        var dotted = DateTimeFormatter.ofPattern("yyyy.MM.dd");
        policy("youth", key, "{\"plcyNo\":\"" + key + "\",\"plcyNm\":\"청년 정책\",\"aplyYmd\":\""
                + compact.format(today.minusDays(3)) + " ~ " + compact.format(today.plusDays(2)) + "\"}");
        policy("lh", key, "{\"PAN_ID\":\"" + key + "\",\"AIS_TP_CD\":\"09\",\"PAN_NM\":\"임대 공고\",\"PAN_SS\":\"접수중\",\"detail\":"
                + "{\"dsSplScdl\":[{\"SBD_LGO_NM\":\"1순위\",\"SBSC_ACP_ST_DT\":\"" + dotted.format(today) + "\",\"SBSC_ACP_CLSG_DT\":\""
                + dotted.format(today.plusDays(5)) + "\"}]}}");
        states.save(account.id(), "savedPolicies", "[\"youth-" + key + "\",\"lh-" + key + "-09-임대 공고\",\"youth-gone\"]");
        list(account).andExpect(jsonPath("$.items.length()").value(2))
                .andExpect(jsonPath("$.items[0].title").value("청년 정책 신청 마감"))
                .andExpect(jsonPath("$.items[0].policyId").value("youth-" + key))
                .andExpect(jsonPath("$.items[1].policyId").value("lh-" + key + "-09-임대 공고"));
    }

    @Test
    void announcesFinishedContractSummaryUnlessTurnedOff() throws Exception {
        Account account = account();
        String fileId = UUID.randomUUID() + ".pdf";
        var file = new DocumentReviewEntity(account.id(), "임대차계약서_test.pdf", fileId, "/x", "application/pdf", 1L);
        file.updateReview("COMPLETED", """
                {"ocrStatus":"COMPLETED","classification":{"documentTypeCode":"LEASE_CONTRACT","documentName":"임대차계약서",
                "needsReview":false,"classificationEvidence":["임대인","임차인"]}}""");
        reviews.saveAndFlush(file);
        states.save(account.id(), "documents", "{\"_fileTypes\":{\"" + fileId + "\":2}}");
        list(account).andExpect(jsonPath("$.items.length()").value(0));

        files.finishAnalysis(account.login(), fileId, ReviewStatus.COMPLETED, null);
        list(account).andExpect(jsonPath("$.items[0].type").value("document"))
                .andExpect(jsonPath("$.items[0].message").value("임대차계약서_test.pdf"));

        states.save(account.id(), "notifications", "{\"types\":{\"document\":false}}");
        list(account).andExpect(jsonPath("$.items.length()").value(0));
    }

    @Test
    void announcesSummaryFinishedAfterRiskAnalysis() throws Exception {
        Account account = account();
        String fileId = UUID.randomUUID() + ".pdf";
        var file = new DocumentReviewEntity(account.id(), "임대차계약서_test.pdf", fileId, "/x", "application/pdf", 1L);
        file.updateReview("COMPLETED", """
                {"ocrStatus":"COMPLETED","fullRiskStored":true,"classification":{"documentTypeCode":"LEASE_CONTRACT",
                "documentName":"임대차계약서","needsReview":false,"classificationEvidence":["임대인","임차인"]}}""");
        reviews.saveAndFlush(file);
        states.save(account.id(), "documents", "{\"_fileTypes\":{\"" + fileId + "\":2}}");

        files.finishAnalysis(account.login(), fileId, ReviewStatus.FAILED, null);
        list(account).andExpect(jsonPath("$.items.length()").value(0));
        files.finishAnalysis(account.login(), fileId, ReviewStatus.COMPLETED, JsonMapper.shared().createObjectNode().put("summary", "요약"));
        list(account).andExpect(jsonPath("$.items.length()").value(1)).andExpect(jsonPath("$.items[0].type").value("document"));
    }
}
