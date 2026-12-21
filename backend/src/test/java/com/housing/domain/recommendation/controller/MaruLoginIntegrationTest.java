/** 마루 로그인 통합 동작을 검증합니다. */
package com.housing.domain.recommendation.controller;

import static org.hamcrest.Matchers.containsString;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.asyncDispatch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.request;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.housing.domain.recommendation.dto.NeighborhoodRecommendationRequest.TransportMode;
import com.housing.domain.recommendation.service.MaruOpenAiClient;
import com.housing.domain.recommendation.service.MaruOpenAiClient.CommuteInput;
import com.housing.domain.recommendation.service.MaruOpenAiClient.CommuteContext;
import com.housing.domain.recommendation.service.MaruOpenAiClient.CommuteField;
import jakarta.servlet.Filter;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.context.WebApplicationContext;
import tools.jackson.databind.ObjectMapper;

@SpringBootTest(properties = {"app.mail.dev-log-code=true", "spring.mail.username="})
@Transactional
class MaruLoginIntegrationTest {

    @Autowired private WebApplicationContext context;
    @Autowired private ObjectMapper json;
    @Autowired @Qualifier("springSecurityFilterChain") private Filter security;
    @MockitoBean private MaruOpenAiClient openAi;

    @Test
    void acceptsTheWebLoginTokenForMaruAndRejectsAnAnonymousRequest() throws Exception {
        var mvc = MockMvcBuilders.webAppContextSetup(context).addFilters(security).build();
        String id = "maru-test-" + UUID.randomUUID().toString().substring(0, 12);
        String email = id + "@example.invalid";
        String password = "test-only-password";
        String verificationPath = "/api/users/email-verifications";
        String chatPath = "/api/maru/chat/stream";
        String input = "버스로 편도 40분이 좋아요";

        var verification = mvc.perform(post(verificationPath).contentType(MediaType.APPLICATION_JSON)
                        .content(json.writeValueAsString(Map.of("email", email))))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
        String code = json.readTree(verification).path("devCode").asString();
        mvc.perform(post(verificationPath + "/confirm").contentType(MediaType.APPLICATION_JSON)
                        .content(json.writeValueAsString(Map.of("email", email, "code", code))))
                .andExpect(status().isNoContent());
        mvc.perform(post("/api/users").contentType(MediaType.APPLICATION_JSON)
                        .content(json.writeValueAsString(Map.of(
                                "email", email, "userId", id, "nickname", "Maru Test", "password", password))))
                .andExpect(status().isOk());

        var login = mvc.perform(post("/api/users/login").contentType(MediaType.APPLICATION_JSON)
                        .content(json.writeValueAsString(Map.of("userId", id, "password", password))))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
        String token = json.readTree(login).path("token").asString();
        String body = json.writeValueAsString(Map.of("message", input));
        when(openAi.interpretCommute(input)).thenReturn(Optional.of(new CommuteInput(TransportMode.BUS_ONLY, 40)));

        mvc.perform(post(chatPath).servletPath(chatPath).contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isUnauthorized());
        var stream = mvc.perform(post(chatPath).servletPath(chatPath).contentType(MediaType.APPLICATION_JSON)
                        .header("Authorization", "Bearer " + token).content(body))
                .andExpect(request().asyncStarted()).andReturn();
        mvc.perform(asyncDispatch(stream))
                .andExpect(status().isOk())
                .andExpect(content().string(containsString("event:commute")))
                .andExpect(content().string(containsString("BUS_ONLY")));

        String followup = "전철을 이용할 것 같아요";
        var confirmed = new CommuteContext(CommuteField.MODE, null, 30);
        when(openAi.interpretCommute(followup, confirmed))
                .thenReturn(Optional.of(new CommuteInput(TransportMode.SUBWAY_ONLY, null)));
        String contextualBody = json.writeValueAsString(Map.of("message", followup, "commuteContext", confirmed));
        var contextualStream = mvc.perform(post(chatPath).servletPath(chatPath).contentType(MediaType.APPLICATION_JSON)
                        .header("Authorization", "Bearer " + token).content(contextualBody))
                .andExpect(request().asyncStarted()).andReturn();
        mvc.perform(asyncDispatch(contextualStream))
                .andExpect(status().isOk())
                .andExpect(content().string(containsString("SUBWAY_ONLY")))
                .andExpect(content().string(containsString("30")));

        String preferenceInput = "러닝할 공원이 걸어서 10분 안에 있었으면 좋겠어요";
        var suggestion = new MaruOpenAiClient.PreferenceSuggestion(List.of(
                new MaruOpenAiClient.PreferenceCard("PARK", "SELECT", 10, true, false)), "");
        when(openAi.interpretPreferences(preferenceInput)).thenReturn(Optional.of(suggestion));

        var preferenceStream = mvc.perform(post(chatPath).servletPath(chatPath).contentType(MediaType.APPLICATION_JSON)
                        .header("Authorization", "Bearer " + token)
                        .content(json.writeValueAsString(Map.of("message", preferenceInput, "interpretPreferences", true))))
                .andExpect(request().asyncStarted()).andReturn();
        mvc.perform(asyncDispatch(preferenceStream))
                .andExpect(status().isOk())
                .andExpect(content().string(containsString("event:preferences")))
                .andExpect(content().string(containsString("\"id\":\"PARK\"")))
                .andExpect(content().string(containsString("\"minutes\":10")));
    }
}
