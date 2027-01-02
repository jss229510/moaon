/** 서류 파일 비즈니스 로직을 처리합니다. */
package com.housing.domain.document.service;

import com.housing.domain.document.entity.DocumentReviewEntity;
import com.housing.domain.document.dto.DocumentProgress;
import com.housing.domain.document.dto.ChecklistStatus;
import com.housing.domain.document.dto.DocumentClassificationDto;
import com.housing.domain.document.repository.DocumentReviewRepository;
import com.housing.domain.user.repository.UserRepository;
import com.housing.global.storage.LocalStateStore;
import com.housing.global.storage.UserStateRepository;
import java.util.*;
import org.springframework.transaction.annotation.Transactional;
import com.housing.domain.document.entity.ChecklistItemEntity;
import com.housing.domain.document.repository.ChecklistItemRepository;
import com.housing.domain.document.enums.*;
import tools.jackson.databind.node.ObjectNode;
import static com.housing.domain.document.service.DocumentDraftService.invalid;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

@Service
@RequiredArgsConstructor
public class DocumentFileService {
    private final UserRepository users;
    private final DocumentReviewRepository reviews;
    private final UserStateRepository states;
    private final LocalStateStore local;
    private final ObjectMapper mapper;
    private final DocumentClassificationService classifier;

    private final ChecklistItemRepository checklist;

    public JsonNode targets(String loginId) {
        return users.findByLoginId(loginId).flatMap(user -> states.find(user.getId(), "documents"))
                .map(mapper::readTree)
                .orElseGet(() -> local.hasUser(loginId) ? local.getUserState(loginId).path("documents")
                        : mapper.createObjectNode())
                .path("_fileTypes");
    }

    @Transactional(readOnly = true)
    public ChecklistStatus checklistStatus(String login) {
        var user = users.findByLoginId(login);
        var docs = user.isPresent() ? documents(login, user.get().getId())
                : local.hasUser(login) ? local.getUserState(login).path("documents") : mapper.createObjectNode();
        var progressByFile = new HashMap<String, DocumentProgress>();
        user.ifPresent(owner -> reviews.findAllByUserIdOrderByCreatedAtDesc(owner.getId()).forEach(file ->
                progressByFile.put(file.getStoredFileName(), progress(file, docs.path("_fileTypes")))));
        return ChecklistStatus.of(docs, progressByFile);
    }

    /** 사용자 상태는 사용 목적만 정한다. 분류 근거는 서버가 보관한 판독 결과만 사용한다. */
    public DocumentProgress progress(DocumentReviewEntity file, JsonNode targets) {
        return progress(file, targets, null);
    }

    // 상세 분석 작업자가 checklist_items만 갱신해도 목록에 반영한다. 본문은 선택한 파일만 읽는다.
    @Transactional(readOnly = true)
    public Map<Long, DocumentProgress> uploadProgress(List<DocumentReviewEntity> uploads, JsonNode targets) {
        var ids = uploads.stream().filter(row -> DocumentType.LEASE_CONTRACT.name().equals(row.getDocumentType()))
                .map(DocumentReviewEntity::getId).toList();
        var statuses = new HashMap<Long, String>();
        if (!ids.isEmpty()) {
            for (var item : checklist.findAllByDocumentReviewIdInAndItemTypeOrderByDisplayOrderAsc(
                    ids, ChecklistItemType.LEASE_AGREEMENT.name())) {
                statuses.putIfAbsent(item.getDocumentReviewId(), Objects.requireNonNullElse(item.getAnalysisStatus(), "PENDING"));
            }
        }
        var result = new HashMap<Long, DocumentProgress>();
        for (var file : uploads) result.put(file.getId(), progress(file, targets, statuses.get(file.getId())));
        return result;
    }

    private DocumentProgress progress(DocumentReviewEntity file, JsonNode targets, String analysisStatus) {
        JsonNode link = targets.path(file.getStoredFileName());
        String target = link.isString() || link.isIntegralNumber() ? link.asString() : null;
        String summary = file.getRecognitionResult();
        if (summary == null || summary.isBlank()) {
            return DocumentProgress.of(target, ReviewStatus.PENDING, null, ReviewStatus.PENDING);
        }
        try {
            JsonNode recognition = mapper.readTree(summary);
            var ocr = ReviewStatus.valueOf(recognition.path("ocrStatus").stringValue(""));
            var result = classifier.classify(recognition.path("classification"));
            var analysis = ReviewStatus.valueOf(analysisStatus != null ? analysisStatus
                    : recognition.path("analysisStatus").stringValue("PENDING"));
            return DocumentProgress.of(target, ocr, result, analysis);
        } catch (JacksonException | IllegalArgumentException invalid) {
            return DocumentProgress.of(target, ReviewStatus.NEEDS_REVIEW, null, ReviewStatus.PENDING);
        }
    }

    /** OCR 연동 지점. 원문과 자유 형식 제목은 검토 메타데이터에 보관하지 않는다. */
    public void recordRecognition(DocumentReviewEntity file, ReviewStatus ocr, DocumentClassificationDto result) {
        var summary = mapper.createObjectNode().put("ocrStatus", ocr.name());
        if (ocr == ReviewStatus.COMPLETED && result != null && !result.needsReview()) {
            var classification = summary.putObject("classification");
            classification.put("documentTypeCode", result.documentTypeCode().name())
                    .put("documentName", result.documentTypeCode().checklistName()).put("needsReview", false);
            var evidence = classification.putArray("classificationEvidence");
            result.classificationEvidence().forEach(evidence::add);
        }
        var status = ocr == ReviewStatus.COMPLETED && !summary.has("classification") ? ReviewStatus.NEEDS_REVIEW : ocr;
        file.updateReview(status.name(), summary.toString());
        reviews.save(file);
    }

    public DocumentReviewEntity requireUpload(String loginId, String fileId) {
        return users.findByLoginId(loginId)
                .flatMap(user -> reviews.findByUserIdAndStoredFileName(user.getId(), fileId))
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "등록된 파일이 없습니다."));
    }

    private Long userId(String login) {
        return users.findByLoginId(login).orElseThrow(() ->
                new ResponseStatusException(HttpStatus.UNAUTHORIZED, "회원 계정이 필요합니다.")).getId();
    }

    public byte[] masked(String login, String fileId) {
        var bytes = reviews.readMasked(userId(login), fileId);
        if (bytes == null) throw new ResponseStatusException(HttpStatus.NOT_FOUND, "저장된 마스킹본이 없습니다.");
        return bytes;
    }

    public JsonNode details(DocumentReviewEntity file) {
        return file.getRecognitionResult() == null ? mapper.createObjectNode() : mapper.readTree(file.getRecognitionResult());
    }

    private DocumentReviewEntity locked(String login, String fileId) {
        return reviews.lockOwned(userId(login),fileId)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND,"등록된 서류가 없습니다."));
    }

    @Transactional
    public DocumentReviewEntity archive(String login, DocumentDraftService.Draft draft, DocumentDraftService.Confirmation request) {
        Long owner = userId(login);
        if (!request.confirmed()) throw invalid("서류 확인이 필요합니다.");
        var values = request.fields();
        if (values == null || !values.keySet().equals(draft.fields().keySet())) throw invalid("확인할 항목이 다릅니다.");
        var type = draft.classification().documentTypeCode();
        String target = draft.itemId();
        if (target == null) target = ChecklistStatus.defaultTarget(type);
        var item = ChecklistItemType.fromTarget(target).orElse(null);
        if (item != null && type != DocumentType.UNKNOWN && !item.accepts(target,type))
            throw invalid("서류 종류와 선택한 항목이 달라요. 연결할 항목을 다시 선택해 주세요.");
        var result = mapper.createObjectNode().put("ocrStatus","COMPLETED");
        result.set("classification", mapper.valueToTree(draft.classification()));
        var confirmed = result.putObject("verification").put("confirmed",true).put("retryCount",draft.retryCount());
        if ((item == ChecklistItemType.PROPERTY_REGISTRY || item == ChecklistItemType.BUILDING_LEDGER)
                && draft.classification().requiresDetailedAnalysis(item)) {
            // 사용자 입력에는 없는 서버 판독 결과를 기존 recognition_result 안에만 기록한다.
            result.set("observations", mapper.valueToTree(draft.observations()));
        }
        var changed = confirmed.putArray("correctedFields");
        var fields = result.putObject("fields");
        values.forEach((key,input) -> {
            String value = DocumentDraftService.checked(key,input);
            if (!value.equals(draft.fields().get(key))) changed.add(key);
            if (value.isEmpty()) fields.putNull(key);
            else if (key.endsWith("Won")) fields.put(key,Long.parseLong(value));
            else fields.put(key,value);
        });
        if (fields.path("startDate").isString() && fields.path("endDate").isString() &&
                fields.path("startDate").asString().compareTo(fields.path("endDate").asString()) > 0)
            throw invalid("계약 종료일이 시작일보다 빠릅니다.");
        if ("JEONSE".equals(fields.path("leaseType").stringValue("")) && fields.path("monthlyRentWon").asLong(0)>0)
            throw invalid("전세 계약의 월세 금액을 확인하세요.");
        Long previous = null;
        if (request.previousFileId() != null) {
            var parent = locked(login,request.previousFileId());
            if (type != DocumentType.LEASE_CONTRACT || item != ChecklistItemType.LEASE_AGREEMENT
                    || !type.name().equals(parent.getDocumentType()) || !"REVISION_REQUESTED".equals(parent.getReviewStatus())
                    || reviews.existsByPreviousDocumentId(parent.getId())) throw invalid("수정 요청 중인 최신 계약서만 연결할 수 있습니다.");
            previous = parent.getId();
        }
        String fileId = UUID.randomUUID()+".pdf";
        String label = type == DocumentType.UNKNOWN ? "서류" : type.checklistName();
        var row = new DocumentReviewEntity(owner,label+"_"+fileId.substring(0,8)+".pdf",fileId,
                "/api/my/contract-files/"+fileId,"application/pdf",(long)draft.pdf().length);
        row.archive(type.name(),previous,result.toString());
        reviews.saveAndFlush(row);
        if (reviews.writeMasked(row.getId(),draft.pdf()) != 1) throw new IllegalStateException("마스킹본 저장 실패");
        if (item != null) {
            var docs = documents(login,owner);
            var links = docs.withObjectProperty("_fileTypes");
            if (target.matches("[0-4]")) links.put(fileId,Integer.parseInt(target));
            else links.put(fileId,target);
            states.save(owner,"documents",docs.toString());
            var kind = item == ChecklistItemType.TAX_CLEARANCE ? target : item.name();
            checklist.save(new ChecklistItemEntity(row.getId(),kind,label,item.ordinal(),
                    draft.classification().requiresDetailedAnalysis(item) ? "PENDING" : null));
        }
        return row;
    }

    private ObjectNode documents(String login,Long owner) {
        var docs = states.find(owner,"documents").map(mapper::readTree)
                .orElseGet(() -> local.hasUser(login) ? local.getUserState(login).path("documents") : mapper.createObjectNode());
        return docs.isObject() ? docs.asObject() : mapper.createObjectNode();
    }

    @Transactional
    public void updateStatus(String login, String fileId, String next, String note) {
        var file = locked(login,fileId);
        if (next == null || !Set.of("NEEDS_REVIEW","REVISION_REQUESTED","COMPLETED").contains(next)
                || reviews.existsByPreviousDocumentId(file.getId())) throw invalid("검토 상태를 변경할 수 없습니다.");
        var result = details(file).asObject();
        if ("REVISION_REQUESTED".equals(next)) {
            if (!"LEASE_CONTRACT".equals(file.getDocumentType()) || note == null || note.isBlank())
                throw invalid("계약서 수정 요청 내용을 입력하세요.");
            result.put("revisionRequest",DocumentDraftService.checked("revisionRequest",note));
        }
        file.updateReview(next,result.toString());
    }

    @Transactional
    public void finishAnalysis(String login, String fileId, ReviewStatus status, JsonNode response) {
        var file = locked(login,fileId);
        if (!progress(file,targets(login)).canAnalyzeLease()) throw invalid("연결된 항목이 바뀌었습니다.");
        var link = checklist.findAllByDocumentReviewIdOrderByDisplayOrderAsc(file.getId()).stream()
                .filter(i -> i.getItemType().equals("LEASE_AGREEMENT")).findFirst()
                .orElseGet(() -> new ChecklistItemEntity(file.getId(),"LEASE_AGREEMENT","임대차계약서",0,null));
        link.review(status.name(),response == null ? null : response.toString());
        checklist.save(link);
        var result = details(file).asObject().put("analysisStatus",status.name());
        String current = file.getReviewStatus();
        if (Set.of("PENDING","FAILED","REVISED").contains(current))
            current = status == ReviewStatus.COMPLETED ? "NEEDS_REVIEW" : "FAILED";
        file.updateReview(current,result.toString());
    }

    @Transactional(readOnly = true)
    public JsonNode analysisResult(String login, String fileId) {
        var file = requireUpload(login,fileId);
        if (!progress(file,targets(login)).canAnalyzeLease()) throw invalid("계약 단계에서만 확인할 수 있습니다.");
        return checklist.findAllByDocumentReviewIdOrderByDisplayOrderAsc(file.getId()).stream()
                .filter(i -> ChecklistItemType.LEASE_AGREEMENT.name().equals(i.getItemType())).findFirst()
                .filter(i -> ReviewStatus.COMPLETED.name().equals(i.getAnalysisStatus()) && i.getAnalysisResult() != null)
                .map(i -> mapper.readTree(i.getAnalysisResult())).filter(JsonNode::isObject)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND,"저장된 요약이 없습니다."));
    }

    public JsonNode revisionContext(String login, DocumentReviewEntity file) {
        if (file.getPreviousDocumentId() == null) return null;
        var parent = reviews.findById(file.getPreviousDocumentId())
                .filter(p -> p.getUserId().equals(file.getUserId())).orElseThrow(() -> invalid("이전 계약서를 확인하세요."));
        var links = targets(login);
        if (!progress(parent,links).canAnalyzeLease() || !progress(file,links).canAnalyzeLease())
            throw invalid("이전 계약서와 수정본 모두 계약 단계에 연결되어야 합니다.");
        var context = mapper.createObjectNode();
        context.set("requestedChange",details(parent).path("revisionRequest"));
        context.set("before",details(parent).path("fields"));
        context.set("after",details(file).path("fields"));
        return context;
    }

    public List<DocumentReviewEntity> listUploads(String loginId) {
        return users.findByLoginId(loginId)
                .map(user -> reviews.findAllByUserIdOrderByCreatedAtDesc(user.getId()))
                .orElseGet(List::of);
    }

    public void recordUpload(String loginId, String fileId, String originalName, String contentType, long size) {
        users.findByLoginId(loginId).ifPresent(user -> reviews.saveAndFlush(new DocumentReviewEntity(
                user.getId(), originalName, fileId, "/api/my/contract-files/" + fileId,
                contentType, size)));
    }

    @Transactional
    public void removeRecord(String loginId, String fileId) {
        var file = locked(loginId,fileId);
        if (reviews.existsByPreviousDocumentId(file.getId()))
            throw invalid("연결된 수정본이 있어요. 최신 수정본부터 삭제해 주세요.");
        var docs = documents(loginId,file.getUserId());
        for (String key : List.of("_fileTypes","_verifiedFiles"))
            if (docs.path(key).isObject()) docs.path(key).asObject().remove(fileId);
        states.save(file.getUserId(),"documents",docs.toString());
        reviews.delete(file);
        reviews.flush();
    }

    public void linkContracts(Long userId, JsonNode contracts) {
        if (!contracts.isArray()) return;
        for (JsonNode contract : contracts) {
            String clientId = contract.path("id").asString("");
            String fileId = contract.path("fileId").asString("");
            if (clientId.isBlank() || clientId.length() > 100 || fileId.isBlank()) continue;
            reviews.findByUserIdAndStoredFileName(userId, fileId)
                    .ifPresent(review -> review.linkContract(clientId));
        }
    }
}
