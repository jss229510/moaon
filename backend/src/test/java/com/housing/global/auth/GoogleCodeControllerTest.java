package com.housing.global.auth;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;
import com.housing.domain.user.controller.UserController;
import com.housing.domain.user.service.EmailVerificationService;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.web.server.ResponseStatusException;

class GoogleCodeControllerTest {
    @Test
    void originIsCheckedBeforeCodeExchange() {
        var exchange = mock(GoogleCodeExchange.class);
        var controller = new UserController(mock(EmailVerificationService.class), mock(LocalAuthService.class),
                mock(SocialLoginService.class), exchange, mock(GoogleTokenVerifier.class), mock(NaverOAuthClient.class), mock(KakaoOAuthClient.class), new SocialLinkTickets());
        ReflectionTestUtils.setField(controller, "googleFrontendOrigin", "http://localhost:5173");
        var request = new MockHttpServletRequest();
        request.addHeader("Origin", "https://evil.example");
        request.addHeader("X-Requested-With", "XmlHttpRequest");
        assertThrows(ResponseStatusException.class, () -> controller.googleLogin(new UserController.GoogleLoginRequest("code", true), request));
        var noHeader = new MockHttpServletRequest();
        noHeader.addHeader("Origin", "http://localhost:5173");
        assertThrows(ResponseStatusException.class, () -> controller.googleLogin(new UserController.GoogleLoginRequest("code", true), noHeader));
        verifyNoInteractions(exchange);
    }

    @Test
    void conflictIssuesOneTimeTicketInsteadOfReusingCode() {
        var exchange = mock(GoogleCodeExchange.class);
        var verifier = mock(GoogleTokenVerifier.class);
        var login = mock(SocialLoginService.class);
        var identity = new SocialIdentity(SocialProvider.GOOGLE, "subject", "test@example.com", "test");
        when(exchange.exchange("code")).thenReturn("id-token");
        when(verifier.verify("id-token")).thenReturn(identity);
        when(login.loginIdentity(identity, true)).thenThrow(new ResponseStatusException(HttpStatus.CONFLICT));
        var tickets = new SocialLinkTickets();
        var controller = new UserController(mock(EmailVerificationService.class), mock(LocalAuthService.class), login, exchange, verifier, mock(NaverOAuthClient.class), mock(KakaoOAuthClient.class), tickets);
        ReflectionTestUtils.setField(controller, "googleFrontendOrigin", "http://localhost:5173");
        var request = new MockHttpServletRequest();
        request.addHeader("Origin", "http://localhost:5173");
        request.addHeader("X-Requested-With", "XmlHttpRequest");
        var response = controller.googleLogin(new UserController.GoogleLoginRequest("code", true), request);
        assertEquals(409, response.getStatusCode().value());
        String ticket = (String) ((Map<?, ?>) response.getBody()).get("linkTicket");
        controller.linkSocial(new UserController.SocialLinkRequest(ticket, "user", "password"), request);
        verify(login).linkIdentity(identity, "user", "password");
        assertThrows(ResponseStatusException.class, () -> controller.linkSocial(new UserController.SocialLinkRequest(ticket, "user", "password"), request));
        verify(exchange, times(1)).exchange("code");
    }

    @Test
    void redirectLoginsCheckOriginAndNeverLogInRejectedCode() {
        var kakao = mock(KakaoOAuthClient.class);
        var naver = mock(NaverOAuthClient.class);
        var login = mock(SocialLoginService.class);
        var controller = new UserController(mock(EmailVerificationService.class), mock(LocalAuthService.class), login,
                mock(GoogleCodeExchange.class), mock(GoogleTokenVerifier.class), naver, kakao, new SocialLinkTickets());
        ReflectionTestUtils.setField(controller, "googleFrontendOrigin", "http://localhost:5173");
        var body = new UserController.NaverLoginRequest("code", "state", true);
        assertThrows(ResponseStatusException.class, () -> controller.naverLogin(body, new MockHttpServletRequest()));
        var kakaoBody = new UserController.KakaoLoginRequest("code", true);
        assertThrows(ResponseStatusException.class, () -> controller.kakaoLogin(kakaoBody, new MockHttpServletRequest()));
        verifyNoInteractions(naver, kakao);
        var request = new MockHttpServletRequest();
        request.addHeader("Origin", "http://localhost:5173");
        request.addHeader("X-Requested-With", "XmlHttpRequest");
        when(naver.authenticate("code", "state")).thenThrow(new ResponseStatusException(HttpStatus.UNAUTHORIZED));
        assertThrows(ResponseStatusException.class, () -> controller.naverLogin(body, request));
        when(kakao.authenticate("code")).thenThrow(new ResponseStatusException(HttpStatus.UNAUTHORIZED));
        assertThrows(ResponseStatusException.class, () -> controller.kakaoLogin(kakaoBody, request));
        verifyNoInteractions(login);
    }
}
