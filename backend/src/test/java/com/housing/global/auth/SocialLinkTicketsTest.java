package com.housing.global.auth;

import static org.junit.jupiter.api.Assertions.*;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import org.junit.jupiter.api.Test;
import org.springframework.web.server.ResponseStatusException;

class SocialLinkTicketsTest {
    @Test
    void ticketsAreSingleUse() {
        var tickets = new SocialLinkTickets();
        var identity = new SocialIdentity(SocialProvider.GOOGLE, "subject", "test@example.com", "test");
        String ticket = tickets.issue(identity);
        assertEquals(identity, tickets.consume(ticket));
        assertThrows(ResponseStatusException.class, () -> tickets.consume(ticket));
    }

    @Test
    void ticketsExpireAfterTwoMinutes() {
        Instant start = Instant.parse("2025-01-01T00:00:00Z");
        class MutableClock extends Clock {
            Instant now = start;
            public Instant instant() { return now; }
            public java.time.ZoneId getZone() { return ZoneOffset.UTC; }
            public Clock withZone(java.time.ZoneId zone) { return this; }
        }
        var clock = new MutableClock();
        var tickets = new SocialLinkTickets(clock);
        String ticket = tickets.issue(new SocialIdentity(SocialProvider.GOOGLE, "subject", "test@example.com", "test"));
        clock.now = start.plusSeconds(120);
        assertThrows(ResponseStatusException.class, () -> tickets.consume(ticket));
    }
}
