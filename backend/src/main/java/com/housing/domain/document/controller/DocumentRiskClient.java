package com.housing.domain.document.controller;

import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.net.http.HttpTimeoutException;
import java.time.Duration;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

@Component
final class DocumentRiskClient {
    private final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(2))
            .version(HttpClient.Version.HTTP_1_1).build();
    private final ObjectMapper mapper;
    private final int port;
    private final String token;

    DocumentRiskClient(ObjectMapper mapper, @Value("${MARU_COORDINATOR_PORT:8000}") int port,
                       @Value("${MARU_SERVICE_TOKEN:}") String token) {
        this.mapper = mapper;
        this.port = port;
        this.token = token;
    }

    ResponseEntity<JsonNode> forward(String owner, String authorization, String fileId, UUID id, boolean submit, DocumentRiskController.ReviewScope scope) {
        var path = "/internal/ai/v1/ocr/" + fileId + "/risk-jobs/" + id;
        var reply = exchange(owner, authorization, path, submit, scope);
        if (!reply.getStatusCode().is2xxSuccessful()) return reply;
        var body = reply.getBody();
        if (body == null || !fileId.equals(body.path("document_id").asString(""))
                || !id.toString().equals(body.path(submit ? "request_id" : "job_id").asString("")))
            throw new ResponseStatusException(HttpStatus.BAD_GATEWAY);
        return reply;
    }

    ResponseEntity<JsonNode> readChat(String owner, String authorization, String suffix) {
        return exchange(owner, authorization, "/internal/ai/v1/contract-files" + suffix, false, null);
    }

    private ResponseEntity<JsonNode> exchange(String owner, String authorization, String path,
                                              boolean submit, DocumentRiskController.ReviewScope scope) {
        if (token.length() < 32 || port < 1 || port > 65535)
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE);
        try {
            var request = HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + path))
                    .timeout(Duration.ofSeconds(8))
                    .header("Authorization", "Bearer " + token)
                    .header("X-Authenticated-User", owner)
                    .header("X-User-Authorization", authorization);
            if (submit) {
                if (scope == null) request.POST(HttpRequest.BodyPublishers.noBody());
                else request.header("Content-Type", "application/json")
                        .POST(HttpRequest.BodyPublishers.ofByteArray(mapper.writeValueAsBytes(scope)));
            }
            var response = http.send(request.build(), HttpResponse.BodyHandlers.ofByteArray());
            int status = response.statusCode();
            if (status != 200 && !(submit && status == 202)) {
                // 내부 서비스 토큰 오류가 브라우저의 로그인 만료로 처리되지 않게 한다.
                if (status == 400 || status == 404 || status == 409 || status == 422 || status == 503 || status == 504)
                    return ResponseEntity.status(status).cacheControl(CacheControl.noStore()).build();
                throw new ResponseStatusException(HttpStatus.BAD_GATEWAY);
            }
            if (response.body().length > 65536) throw new ResponseStatusException(HttpStatus.BAD_GATEWAY);
            JsonNode body = mapper.readTree(response.body());
            if (body == null || !(body.isObject() || body.isArray()))
                throw new ResponseStatusException(HttpStatus.BAD_GATEWAY);
            return ResponseEntity.status(status).cacheControl(CacheControl.noStore()).body(body);
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE);
        } catch (HttpTimeoutException timeout) {
            throw new ResponseStatusException(HttpStatus.GATEWAY_TIMEOUT);
        } catch (IOException | IllegalArgumentException | tools.jackson.core.JacksonException failure) {
            throw new ResponseStatusException(HttpStatus.BAD_GATEWAY);
        }
    }
}
