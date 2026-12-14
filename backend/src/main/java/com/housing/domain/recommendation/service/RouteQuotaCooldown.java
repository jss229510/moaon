/** 경로 사용량 제한 대기 시간 기능을 제공합니다. */
package com.housing.domain.recommendation.service;

import tools.jackson.core.JacksonException;
import tools.jackson.databind.ObjectMapper;

import java.io.IOException;
import java.time.Duration;
import java.time.Instant;

final class RouteQuotaCooldown {
    private static final Duration RETRY_DELAY = Duration.ofMinutes(5);
    private volatile Instant retryAt = Instant.EPOCH;

    void check() throws QuotaExceededException {
        if (Instant.now().isBefore(retryAt)) {
            throw new QuotaExceededException();
        }
    }

    void checkKakaoResponse(int status, byte[] body, ObjectMapper mapper) throws QuotaExceededException {
        if (status == 429) {
            throw exceeded();
        }
        if (status == 400) {
            try {
                int code = mapper.readTree(body).path("code").asInt();
                if (code == -10 || code == -11) {
                    throw exceeded();
                }
            } catch (JacksonException ignored) {
                // The client handles other HTTP errors as unavailable.
            }
        }
    }

    QuotaExceededException exceeded() {
        retryAt = Instant.now().plus(RETRY_DELAY);
        return new QuotaExceededException();
    }

    static final class QuotaExceededException extends IOException {
        private QuotaExceededException() {
            super("Route provider quota exceeded");
        }
    }
}
