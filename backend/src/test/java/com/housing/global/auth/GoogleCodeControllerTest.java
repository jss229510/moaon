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
                mock(GoogleLoginService.class), exchange, mock(GoogleTokenVerifier.class), new GoogleLinkTickets());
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
        var login = mock(GoogleLoginService.class);
        var identity = new GoogleTokenVerifier.Identity("subject", "test@example.com", "test");
        when(exchange.exchange("code")).thenReturn("id-token");
        when(verifier.verify("id-token")).thenReturn(identity);
        when(login.loginIdentity(identity, true)).thenThrow(new ResponseStatusException(HttpStatus.CONFLICT));
        var tickets = new GoogleLinkTickets();
        var controller = new UserController(mock(EmailVerificationService.class), mock(LocalAuthService.class), login, exchange, verifier, tickets);
        ReflectionTestUtils.setField(controller, "googleFrontendOrigin", "http://localhost:5173");
        var request = new MockHttpServletRequest();
        request.addHeader("Origin", "http://localhost:5173");
        request.addHeader("X-Requested-With", "XmlHttpRequest");
        var response = controller.googleLogin(new UserController.GoogleLoginRequest("code", true), request);
        assertEquals(409, response.getStatusCode().value());
        String ticket = (String) ((Map<?, ?>) response.getBody()).get("linkTicket");
        controller.linkGoogle(new UserController.GoogleLinkRequest(ticket, "user", "password"), request);
        verify(login).linkIdentity(identity, "user", "password");
        assertThrows(ResponseStatusException.class, () -> controller.linkGoogle(new UserController.GoogleLinkRequest(ticket, "user", "password"), request));
        verify(exchange, times(1)).exchange("code");
    }
}
