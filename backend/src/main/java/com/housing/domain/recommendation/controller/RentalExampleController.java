package com.housing.domain.recommendation.controller;

import com.housing.domain.recommendation.service.RentalExampleService;
import jakarta.validation.Valid;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

import java.io.IOException;
import java.util.concurrent.Semaphore;

/** Returns authenticated users' historical rental examples and location-based lifestyle rankings. */
@RestController
@RequestMapping("/api/my/rental-examples")
public final class RentalExampleController {
    private final RentalExampleService service;
    private final Semaphore inFlight = new Semaphore(2);

    public RentalExampleController(RentalExampleService service) {
        this.service = service;
    }

    @PostMapping("/search")
    public ResponseEntity<RentalExampleService.Response> search(@Valid @RequestBody RentalExampleService.Request request,
            @RequestParam(required = false) String area) {
        if (!inFlight.tryAcquire()) {
            return ResponseEntity.status(HttpStatus.SERVICE_UNAVAILABLE).header(HttpHeaders.RETRY_AFTER, "3").build();
        }
        try {
            return ResponseEntity.ok(service.search(request, area));
        } catch (IllegalArgumentException invalidRegion) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, invalidRegion.getMessage(), invalidRegion);
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "실거래 사례 분석이 중단됐어요.");
        } catch (IOException unavailable) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "실거래 사례를 불러올 수 없어요.");
        } finally {
            inFlight.release();
        }
    }
}
