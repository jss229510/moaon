package com.housing.domain.recommendation.service;

import com.housing.domain.recommendation.dto.NeighborhoodRecommendationRequest.BuildingType;
import java.io.IOException;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Duration;
import java.time.YearMonth;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentMatchers;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

class MolitRentDeadlineTest {
    @Test
    @SuppressWarnings("unchecked")
    void deadlineLookupDoesNotWaitForAnotherFetchHoldingCacheLock() throws Exception {
        HttpClient http = mock(HttpClient.class);
        HttpResponse<byte[]> response = mock(HttpResponse.class);
        when(response.statusCode()).thenReturn(200);
        when(response.body()).thenReturn(("<response><header><resultCode>00</resultCode></header>"
                + "<body><totalCount>0</totalCount><items/></body></response>").getBytes(StandardCharsets.UTF_8));
        CountDownLatch holdingLock = new CountDownLatch(1);
        CountDownLatch release = new CountDownLatch(1);
        AtomicInteger calls = new AtomicInteger();
        when(http.send(any(HttpRequest.class), ArgumentMatchers.<HttpResponse.BodyHandler<byte[]>>any()))
                .thenAnswer(invocation -> {
                    if (calls.incrementAndGet() == 1) {
                        holdingLock.countDown();
                        if (!release.await(5, TimeUnit.SECONDS)) throw new IOException("test timed out");
                    }
                    return response;
                });
        var client = new MolitRentClient("fake-key", http, Clock.systemUTC());
        var pool = Executors.newFixedThreadPool(2);
        try {
            var first = pool.submit(() -> client.fetch(BuildingType.APARTMENT, "26350", YearMonth.of(2026, 1)));
            assertTrue(holdingLock.await(3, TimeUnit.SECONDS));
            var second = pool.submit(() -> client.fetchWithinDeadline(BuildingType.APARTMENT, "26350",
                    YearMonth.of(2026, 1), System.nanoTime() + Duration.ofSeconds(3).toNanos()));
            assertTrue(second.get(2, TimeUnit.SECONDS).isEmpty());
            release.countDown();
            first.get(3, TimeUnit.SECONDS);
        } finally {
            release.countDown();
            pool.shutdownNow();
        }
    }

    @Test
    void expiredDeadlineDoesNotStartHttp() {
        HttpClient http = mock(HttpClient.class);
        var client = new MolitRentClient("fake-key", http, Clock.systemUTC());
        assertThrows(IOException.class, () -> client.fetchWithinDeadline(BuildingType.APARTMENT,
                "26350", YearMonth.of(2026, 1), System.nanoTime() - 1));
        verifyNoInteractions(http);
    }

    @Test
    @SuppressWarnings("unchecked")
    void deadlineStopsPaginationAndDoesNotCacheIncompleteResponse() throws Exception {
        HttpClient http = mock(HttpClient.class);
        HttpResponse<byte[]> response = mock(HttpResponse.class);
        when(response.statusCode()).thenReturn(200);
        byte[] page = ("<response><header><resultCode>00</resultCode></header>"
                + "<body><totalCount>2</totalCount><items><item><umdNm>우동</umdNm>"
                + "<deposit>1000</deposit><monthlyRent>50</monthlyRent></item></items></body></response>")
                .getBytes(StandardCharsets.UTF_8);
        byte[] complete = new String(page, StandardCharsets.UTF_8).replace("<totalCount>2", "<totalCount>1")
                .getBytes(StandardCharsets.UTF_8);
        when(response.body()).thenReturn(page, complete);
        when(http.send(any(HttpRequest.class), ArgumentMatchers.<HttpResponse.BodyHandler<byte[]>>any()))
                .thenAnswer(invocation -> { Thread.sleep(600); return response; });
        var client = new MolitRentClient("fake-key", http, Clock.systemUTC());
        assertThrows(IOException.class, () -> client.fetchWithinDeadline(BuildingType.APARTMENT,
                "26350", YearMonth.of(2026, 1), System.nanoTime() + Duration.ofMillis(500).toNanos()));
        verify(http, times(1)).send(any(HttpRequest.class), ArgumentMatchers.<HttpResponse.BodyHandler<byte[]>>any());
        assertEquals(1, client.fetchWithinDeadline(BuildingType.APARTMENT, "26350", YearMonth.of(2026, 1),
                System.nanoTime() + Duration.ofSeconds(5).toNanos()).size());
        verify(http, times(2)).send(any(HttpRequest.class), ArgumentMatchers.<HttpResponse.BodyHandler<byte[]>>any());
    }
}
