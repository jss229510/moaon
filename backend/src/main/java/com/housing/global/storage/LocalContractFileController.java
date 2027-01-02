package com.housing.global.storage;

import com.housing.domain.document.dto.*;
import com.housing.domain.document.entity.DocumentReviewEntity;
import com.housing.domain.document.enums.ChecklistItemType;
import com.housing.domain.document.enums.DocumentType;
import com.housing.domain.document.enums.ReviewStatus;
import com.housing.domain.document.service.*;
import com.housing.global.auth.LocalAuthService;
import com.fasterxml.jackson.annotation.JsonInclude;
import jakarta.servlet.http.HttpServletRequest;
import java.io.IOException;
import java.time.OffsetDateTime;
import java.util.Arrays;
import java.util.List;
import lombok.RequiredArgsConstructor;
import org.springframework.http.*;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.JsonNode;

/** 원본은 요청 스트림으로만 받고, 확인한 마스킹 열람본만 DB에서 제공한다. */
@RestController
@RequestMapping("/api/my/contract-files")
@RequiredArgsConstructor
public class LocalContractFileController {
    private final LocalAuthService localAuthService;
    private final DocumentFileService files;
    private final ContractAnalysisService analysis;
    private final DocumentDraftService drafts;

    @ExceptionHandler(ResponseStatusException.class)
    public ResponseEntity<ProblemDetail> documentError(ResponseStatusException error) {
        return ResponseEntity.status(error.getStatusCode()).cacheControl(CacheControl.noStore()).body(error.getBody());
    }

    public record UploadedFile(String fileId, String originalName, String contentType, long size,
            DocumentProgress progress, Long reviewId, Long previousDocumentId, String reviewStatus,
            OffsetDateTime createdAt, JsonNode fields, JsonNode verification, String revisionRequest,
            @JsonInclude(JsonInclude.Include.NON_NULL) JsonNode observations,
            @JsonInclude(JsonInclude.Include.NON_NULL) RiskState risk) {}
    public record RiskState(String status, String jobId, boolean full, boolean partial, boolean summary) {}
    public record StatusChange(String status, String revisionRequest) {}

    private UploadedFile describe(DocumentReviewEntity row, DocumentProgress progress) {
        var result = files.details(row);
        var observations = progress.detailedAnalysisAllowed() && result.at("/verification/confirmed").asBoolean(false)
                && (progress.documentTypeCode() == DocumentType.REAL_ESTATE_REGISTER
                    || progress.documentTypeCode() == DocumentType.BUILDING_REGISTER)
                ? result.get("observations") : null;
        var job = result.path("riskJob");
        String state = DocumentRiskStore.expired(job) ? "FAILED" : job.path("status").asString("PENDING");
        var risk = progress.detailedAnalysisAllowed() && job.isObject() ? new RiskState(state,
                "PROCESSING".equals(state) ? job.path("id").asString() : null,
                result.path("fullRiskStored").asBoolean(false),result.has("partialRisk"),result.has("openAiSummary")) : null;
        return new UploadedFile(row.getStoredFileName(),row.getOriginalFileName(),row.getFileType(),row.getFileSize(),
                progress,row.getId(),row.getPreviousDocumentId(),row.getReviewStatus(),row.getCreatedAt(),
                result.path("fields"),result.path("verification"),result.path("revisionRequest").stringValue(null),observations,risk);
    }

    @GetMapping
    public List<UploadedFile> list(@RequestHeader(value="Authorization",required=false) String authorization) {
        String login = currentUserId(authorization);
        var targets = files.targets(login);
        var uploads = files.listUploads(login);
        var progress = files.uploadProgress(uploads, targets);
        return uploads.stream().map(row -> describe(row,progress.get(row.getId()))).toList();
    }

    @GetMapping("/checklist")
    public List<ChecklistPolicy> checklist(@RequestHeader(value="Authorization",required=false) String authorization) {
        currentUserId(authorization);
        return Arrays.stream(ChecklistItemType.values()).map(ChecklistPolicy::of).toList();
    }

    @GetMapping("/checklist-status")
    public ResponseEntity<ChecklistStatus> checklistStatus(@RequestHeader(value="Authorization",required=false) String authorization) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(files.checklistStatus(currentUserId(authorization)));
    }

    @PostMapping(value="/drafts", consumes=MediaType.APPLICATION_OCTET_STREAM_VALUE)
    public ResponseEntity<DocumentDraftService.Draft> draft(
            @RequestHeader(value="Authorization",required=false) String authorization,
            @RequestParam(required=false) String itemId, @RequestParam(required=false) String id,
            HttpServletRequest request) throws IOException {
        String login = currentUserId(authorization);
        if (request.getContentLengthLong() > DocumentDraftService.MAX_BYTES)
            throw new ResponseStatusException(HttpStatus.PAYLOAD_TOO_LARGE);
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(drafts.read(login,itemId,id,request.getInputStream()));
    }

    @DeleteMapping("/drafts/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void discard(@RequestHeader(value="Authorization",required=false) String authorization, @PathVariable String id) {
        drafts.cancel(currentUserId(authorization),id);
    }

    @PostMapping(value="/confirm",consumes=MediaType.APPLICATION_JSON_VALUE)
    public UploadedFile confirm(@RequestHeader(value="Authorization",required=false) String authorization,
                                @RequestBody DocumentDraftService.Confirmation request) {
        String login = currentUserId(authorization);
        var row = drafts.confirm(login,request,draft -> files.archive(login,draft,request));
        return describe(row,files.progress(row,files.targets(login)));
    }

    @PutMapping("/{fileId}/status")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void status(@RequestHeader(value="Authorization",required=false) String authorization,
                       @PathVariable String fileId, @RequestBody StatusChange change) {
        files.updateStatus(currentUserId(authorization),fileId,change.status(),change.revisionRequest());
    }

    public JsonNode result(String authorization, String fileId, java.util.List<String> excluded) {
        return result(authorization,fileId,excluded,"default");
    }

    @GetMapping("/{fileId}/analysis")
    public JsonNode result(@RequestHeader(value="Authorization",required=false) String authorization,
                           @PathVariable String fileId,
                           @RequestParam(name="exclude", required=false) java.util.List<String> excluded,
                           @RequestParam(defaultValue="default") String source) {
        if (excluded != null && (excluded.size() > 12 || excluded.stream().anyMatch(t -> t.isBlank() || t.length() > 40)))
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "제외 항목을 확인하세요.");
        String login = currentUserId(authorization);
        JsonNode result = "default".equals(source) ? files.analysisResult(login,fileId)
                : files.analysisResult(login,fileId,source);
        ContractAnalysisService.omitExcludedTopics(result, excluded);
        return result;
    }

    public JsonNode analyze(String authorization, String fileId, String itemId) {
        return analyze(authorization, fileId, itemId, null);
    }

    public record ReviewRequest(@jakarta.validation.constraints.Size(max = 500) String userRequest, @jakarta.validation.constraints.Size(max = 12) java.util.List<@jakarta.validation.constraints.NotBlank @jakarta.validation.constraints.Size(max = 40) String> excludedTopics) {}

    @PostMapping("/{fileId}/analyze")
    public JsonNode analyze(@RequestHeader(value="Authorization",required=false) String authorization,
                            @PathVariable String fileId, @RequestParam(required=false) String itemId,
                            @jakarta.validation.Valid @RequestBody(required=false) ReviewRequest request) {
        String login = currentUserId(authorization);
        if (!fileId.matches("[0-9a-f-]{36}[.]pdf") || ChecklistItemType.fromTarget(itemId).isEmpty())
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,"파일과 항목을 확인하세요.");
        var file = files.requireUpload(login,fileId);
        var progress = files.progress(file,files.targets(login));
        if (!itemId.equals(progress.itemId()) || !progress.canAnalyzeLease())
            throw new ResponseStatusException(HttpStatus.CONFLICT,"계약 단계에서 확인한 임대차계약서만 분석할 수 있습니다.");
        var bytes = files.masked(login,fileId);
        JsonNode result;
        try {
            var revision = files.revisionContext(login,file);
            if (request != null && request.userRequest() != null && !request.userRequest().isBlank())
                result = analysis.analyze(bytes, progress, revision, request.userRequest(), request.excludedTopics());
            else result = revision == null ? analysis.analyze(bytes,progress) : analysis.analyze(bytes,progress,revision);
        } catch (ResponseStatusException error) {
            files.finishAnalysis(login,fileId,ReviewStatus.FAILED,null);
            throw error;
        }
        files.finishAnalysis(login,fileId,ReviewStatus.COMPLETED,result);
        return result;
    }

    @GetMapping("/{fileId}")
    public ResponseEntity<byte[]> download(@RequestHeader(value="Authorization",required=false) String authorization,
            @PathVariable String fileId, @RequestParam(defaultValue="false") boolean download) {
        var bytes = files.masked(currentUserId(authorization),fileId);
        var disposition = download ? ContentDisposition.attachment() : ContentDisposition.inline();
        return ResponseEntity.ok().contentType(MediaType.APPLICATION_PDF).cacheControl(CacheControl.noStore())
                .header(HttpHeaders.CONTENT_DISPOSITION,disposition.filename("moaon-masked.pdf").build().toString())
                .header("X-Content-Type-Options","nosniff").body(bytes);
    }

    @DeleteMapping("/{fileId}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void delete(@RequestHeader(value="Authorization",required=false) String authorization, @PathVariable String fileId) {
        files.removeRecord(currentUserId(authorization),fileId);
    }

    private String currentUserId(String authorization) {
        if (authorization == null || !authorization.startsWith("Bearer ")) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "로그인 토큰이 필요합니다.");
        }
        return localAuthService.requireUser(authorization.substring(7)).userId();
    }
}
