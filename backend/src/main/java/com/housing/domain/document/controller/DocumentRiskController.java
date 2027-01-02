package com.housing.domain.document.controller;

import com.housing.domain.document.service.DocumentFileService;
import com.housing.domain.document.service.DocumentRiskStore;
import com.housing.global.auth.LocalAuthService;
import java.util.Set;
import java.util.UUID;
import lombok.RequiredArgsConstructor;
import org.springframework.http.*;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

/** 자체 모델의 비동기 분석. 저장 트랜잭션이 끝난 결과만 사용자에게 공개한다. */
@RestController
@RequestMapping("/api/my/contract-files/{fileId}")
@RequiredArgsConstructor
public class DocumentRiskController {
    private final LocalAuthService auth;
    private final DocumentFileService files;
    private final DocumentRiskClient client;
    private final DocumentRiskStore store;
    private final DocumentRiskWorker worker;
    private final ObjectMapper mapper;

    private String owner(String authorization, String fileId) {
        if (authorization == null || !authorization.startsWith("Bearer "))
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED);
        String login = auth.requireUser(authorization.substring(7)).userId();
        if (!fileId.matches("[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}[.]pdf"))
            throw new ResponseStatusException(HttpStatus.NOT_FOUND);
        return login;
    }

    // 마루가 같은 사용자 인증으로 접수·조회 시마다 다시 확인하는 단일 서류 조회 경로.
    @GetMapping("/risk-input")
    public ResponseEntity<JsonNode> input(@RequestHeader(value="Authorization", required=false) String authorization,
            @PathVariable String fileId, @RequestParam(defaultValue="false") boolean evidence) {
        String login = owner(authorization, fileId);
        var file = files.requireUpload(login, fileId);
        var progress = files.progress(file, files.targets(login));
        var details = files.details(file);
        boolean supported = switch (progress.documentTypeCode()) {
            case LEASE_CONTRACT -> progress.canAnalyzeLease();
            case REAL_ESTATE_REGISTER -> "registry".equals(progress.itemId());
            case BUILDING_REGISTER -> "building".equals(progress.itemId());
            default -> false;
        };
        if (!supported || !progress.detailedAnalysisAllowed()
                || !details.at("/verification/confirmed").isBoolean()
                || !details.at("/verification/confirmed").booleanValue())
            throw new ResponseStatusException(HttpStatus.CONFLICT, "확인 후 저장한 분석 대상 서류를 선택하세요.");

        var body = mapper.createObjectNode().put("owner", login);
        var upload = body.putObject("upload").put("fileId", fileId)
                .put("size", file.getFileSize()).put("contentType", file.getFileType());
        upload.set("progress", mapper.valueToTree(progress));
        upload.putObject("verification").put("confirmed", true);
        if (evidence && progress.canAnalyzeLease()) {
            var fields = upload.putObject("fields");
            for (String key : Set.of("leaseType", "monthlyRentWon", "depositWon", "maintenanceFeeWon",
                    "startDate", "endDate", "specialClauses")) {
                if (details.path("fields").has(key)) fields.set(key, details.path("fields").get(key));
            }
        } else if (evidence && details.has("observations")) {
            upload.set("observations", details.get("observations"));
        }
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(body);
    }

    record ReviewScope(@jakarta.validation.constraints.Size(max=500) String userRequest,
            @jakarta.validation.constraints.Size(max=12) java.util.List<@jakarta.validation.constraints.NotBlank @jakarta.validation.constraints.Size(max=40) String> excludedTopics) {}

    @PostMapping("/risk-jobs/{requestId}")
    public ResponseEntity<JsonNode> submit(@RequestHeader(value="Authorization", required=false) String authorization,
            @PathVariable String fileId, @PathVariable UUID requestId,
            @jakarta.validation.Valid @RequestBody(required=false) ReviewScope scope) {
        String login = owner(authorization,fileId);
        var reply = client.forward(login,authorization,fileId,requestId,true,scope);
        if (!reply.getStatusCode().is2xxSuccessful()) return reply;
        var body = reply.getBody();
        UUID job;
        try { job = UUID.fromString(body.path("job_id").asString("")); }
        catch (IllegalArgumentException invalid) { throw new ResponseStatusException(HttpStatus.BAD_GATEWAY); }
        if (store.begin(login,fileId,job,"PROCESSING".equals(body.path("status").asString(""))))
            worker.watch(login,authorization,fileId,job);
        return ResponseEntity.accepted().cacheControl(CacheControl.noStore())
                .body(store.ticket(login,fileId,job).put("request_id",requestId.toString()));
    }

    @GetMapping("/risk-jobs/{jobId}")
    public ResponseEntity<JsonNode> status(@RequestHeader(value="Authorization", required=false) String authorization,
            @PathVariable String fileId, @PathVariable UUID jobId) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore())
                .body(store.ticket(owner(authorization,fileId),fileId,jobId));
    }
}
