package com.housing.domain.document.service;

import com.housing.domain.document.dto.DocumentProgress;
import com.housing.domain.document.entity.DocumentReviewEntity;
import java.time.Instant;
import java.util.UUID;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.node.ObjectNode;

/** 짧은 DB 트랜잭션으로 접수와 종료를 구분한다. 모델을 기다리는 동안 행 잠금을 잡지 않는다. */
@Service
@RequiredArgsConstructor
public class DocumentRiskStore {
    private final DocumentFileService files;
    private final ObjectMapper mapper;

    public static boolean expired(JsonNode job) {
        return "PROCESSING".equals(job.path("status").asString(""))
                && job.path("expires").asLong(0) <= Instant.now().getEpochSecond();
    }

    private DocumentProgress eligible(String login, DocumentReviewEntity file, JsonNode data) {
        var p = files.progress(file,files.targets(login));
        if (!p.detailedAnalysisAllowed() || !data.at("/verification/confirmed").isBoolean()
                || !data.at("/verification/confirmed").asBoolean())
            throw new ResponseStatusException(HttpStatus.CONFLICT,"확인한 서류 연결을 다시 확인하세요.");
        return p;
    }

    @Transactional
    public boolean begin(String login, String fileId, UUID jobId, boolean processing) {
        var file = files.locked(login,fileId);
        var data = files.details(file).asObject();
        var progress = eligible(login,file,data);
        var previous = data.path("riskJob");
        if (jobId.toString().equals(previous.path("id").asString(""))) return false;
        // 과거 요청 ID를 재전송해 완료된 다른 작업을 덮어쓰지 않는다.
        if (!processing || ("PROCESSING".equals(previous.path("status").asString("")) && !expired(previous)))
            throw new ResponseStatusException(HttpStatus.CONFLICT);
        var link = files.analysisLink(file,progress,true);
        data.putObject("riskJob").put("id",jobId.toString()).put("status","PROCESSING")
                .put("expires",Instant.now().plusSeconds(340).getEpochSecond());
        if (!"COMPLETED".equals(link.getAnalysisStatus()) || link.getAnalysisResult() == null)
            link.review("PROCESSING",null);
        file.updateReview(file.getReviewStatus(),data.toString());
        return true;
    }

    @Transactional
    public void finish(String login, String fileId, UUID jobId, JsonNode result) {
        var file = files.locked(login,fileId);
        var data = files.details(file).asObject();
        var job = data.path("riskJob");
        if (!jobId.toString().equals(job.path("id").asString(""))
                || !"PROCESSING".equals(job.path("status").asString(""))) return;
        var progress = eligible(login,file,data);
        var link = files.analysisLink(file,progress,false);
        boolean previous = "COMPLETED".equals(link.getAnalysisStatus()) && link.getAnalysisResult() != null;
        if (result == null || expired(job)) {
            job.asObject().put("status","FAILED");
            if (!previous) link.review("FAILED",null);
        } else {
            var report = DocumentRiskReport.build(mapper,progress.documentTypeCode(),data,result);
            boolean partial = report.path("partial").asBoolean();
            if (partial) {
                data.set("partialRisk",report);
                if (!previous) link.review("PENDING",null);
            } else {
                if (previous && progress.canAnalyzeLease() && !data.path("fullRiskStored").asBoolean(false))
                    data.set("openAiSummary",mapper.readTree(link.getAnalysisResult()));
                link.review("COMPLETED",report.toString());
                data.put("fullRiskStored",true);
            }
            job.asObject().put("status","COMPLETED").put("partial",partial);
        }
        file.updateReview(file.getReviewStatus(),data.toString());
    }

    @Transactional(readOnly=true)
    public ObjectNode ticket(String login, String fileId, UUID jobId) {
        var file = files.requireUpload(login,fileId);
        var data = files.details(file);
        eligible(login,file,data);
        var job = data.path("riskJob");
        if (!jobId.toString().equals(job.path("id").asString("")))
            throw new ResponseStatusException(HttpStatus.NOT_FOUND);
        String status = expired(job) ? "FAILED" : job.path("status").asString();
        var response = mapper.createObjectNode().put("document_id",fileId)
                .put("job_id",jobId.toString()).put("status",status);
        if ("COMPLETED".equals(status)) {
            var report = files.analysisResult(login,fileId,job.path("partial").asBoolean(false) ? "partial" : "risk");
            response.set("result",report);
            response.put("message",report.path("summary").asString());
        } else response.put("message","FAILED".equals(status) ? "분석 또는 저장에 실패했어요. 다시 시도해 주세요." : "분석 중입니다.");
        return response;
    }
}
