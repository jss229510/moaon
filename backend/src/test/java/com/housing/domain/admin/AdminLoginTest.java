package com.housing.domain.admin;

import com.housing.domain.admin.controller.AdminAuthController;
import com.housing.domain.admin.entity.AdminAccountEntity;
import com.housing.domain.admin.repository.AdminAccountRepository;
import com.housing.domain.admin.service.AdminAuthService;
import com.housing.global.auth.JwtTokenService;
import java.util.Optional;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

class AdminLoginTest {
    private final AdminAccountRepository accounts = mock(AdminAccountRepository.class);
    private final JwtTokenService tokens = mock(JwtTokenService.class);
    private final BCryptPasswordEncoder encoder = new BCryptPasswordEncoder(4);
    private MockMvc mvc;

    @BeforeEach
    void setUp() {
        mvc = MockMvcBuilders.standaloneSetup(new AdminAuthController(
                new AdminAuthService(accounts, encoder, tokens))).build();
    }

    private void existingAdmin(String loginId) {
        var account = mock(AdminAccountEntity.class);
        when(account.getId()).thenReturn((short) 1);
        when(account.getLoginId()).thenReturn(loginId);
        when(account.isEnabled()).thenReturn(true);
        when(account.getPasswordHash()).thenReturn(encoder.encode("example-pass!"));
        when(accounts.findByLoginIdIgnoreCase(loginId)).thenReturn(Optional.of(account));
        when(tokens.issue("1", "ADMIN")).thenReturn("test-session");
    }

    @Test
    void issuesAdminSessionForLoginId() throws Exception {
        existingAdmin("team_1");
        mvc.perform(post("/api/admin/login").contentType(MediaType.APPLICATION_JSON)
                .content("""
                        {"loginId":"Team_1","password":"example-pass!"}
                        """))
            .andExpect(status().isOk()).andExpect(jsonPath("$.loginId").value("team_1"))
            .andExpect(jsonPath("$.token").value("test-session"));
    }

    @Test
    void rejectsIncorrectPasswordWithoutIssuingToken() throws Exception {
        existingAdmin("team_1");
        mvc.perform(post("/api/admin/login").contentType(MediaType.APPLICATION_JSON)
                .content("""
                        {"loginId":"team_1","password":"incorrect-pass!"}
                        """))
            .andExpect(status().isUnauthorized());
        verifyNoInteractions(tokens);
    }

    @Test
    void acceptsThePreviousRequestFormatForAnExistingAccount() throws Exception {
        existingAdmin("old@example.org");
        mvc.perform(post("/api/admin/login").contentType(MediaType.APPLICATION_JSON)
                .content("""
                        {"email":"old@example.org","password":"example-pass!"}
                        """))
            .andExpect(status().isOk()).andExpect(jsonPath("$.loginId").value("old@example.org"));
    }
}
