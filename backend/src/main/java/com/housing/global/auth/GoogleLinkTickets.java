package com.housing.global.auth;

import java.security.SecureRandom;
import java.time.Clock;
import java.time.Instant;
import java.util.Base64;
import java.util.HashMap;
import java.util.Map;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ResponseStatusException;

/** 검증된 계정만 짧게 보관하며 연결 시도 한 번에 티켓을 소모한다. */
@Component
public class GoogleLinkTickets {
    private record Entry(GoogleTokenVerifier.Identity identity, Instant expires) {}
    private final Map<String, Entry> entries = new HashMap<>();
    private final SecureRandom random = new SecureRandom();
    private final Clock clock;

    public GoogleLinkTickets() { this(Clock.systemUTC()); }
    GoogleLinkTickets(Clock clock) { this.clock = clock; }

    public synchronized String issue(GoogleTokenVerifier.Identity identity) {
        Instant now = clock.instant();
        entries.values().removeIf(value -> !value.expires().isAfter(now));
        if (entries.size() >= 1024) throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "잠시 후 다시 시도해 주세요.");
        byte[] bytes = new byte[32];
        String ticket;
        do { random.nextBytes(bytes); ticket = Base64.getUrlEncoder().withoutPadding().encodeToString(bytes); }
        while (entries.containsKey(ticket));
        entries.put(ticket, new Entry(identity, now.plusSeconds(120)));
        return ticket;
    }

    public synchronized GoogleTokenVerifier.Identity consume(String ticket) {
        Entry entry = entries.remove(ticket);
        if (entry == null || !entry.expires().isAfter(clock.instant())) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Google 인증이 만료되었습니다. 다시 로그인해 주세요.");
        }
        return entry.identity();
    }
}
