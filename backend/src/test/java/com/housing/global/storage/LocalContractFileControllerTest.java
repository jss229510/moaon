/** 로컬 계약서 파일 컨트롤러 동작을 검증합니다. */
package com.housing.global.storage;

import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import com.housing.domain.document.service.ContractAnalysisService;
import com.housing.domain.document.dto.DocumentClassificationDto;
import com.housing.domain.document.dto.DocumentProgress;
import com.housing.domain.document.entity.DocumentReviewEntity;
import com.housing.domain.document.enums.DocumentType;
import com.housing.domain.document.enums.ReviewStatus;
import java.util.List;
import com.housing.domain.document.service.DocumentDraftService;
import tools.jackson.databind.ObjectMapper;
import com.housing.domain.document.service.DocumentFileService;
import com.housing.global.auth.LocalAuthService;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

class LocalContractFileControllerTest {
    private static final String FILE_ID = "123e4567-e89b-12d3-a456-426614174000.pdf";


    @Test
    void analysisRequiresLogin() {
        ContractAnalysisService analysis = mock(ContractAnalysisService.class);
        LocalContractFileController controller = controller(mock(LocalAuthService.class), analysis);

        ResponseStatusException error = assertThrows(ResponseStatusException.class,
                () -> controller.analyze(null, FILE_ID, "2"));

        assertEquals(HttpStatus.UNAUTHORIZED, error.getStatusCode());
        verifyNoInteractions(analysis);
    }

    @Test
    void analysisCannotReadAnotherUsersFile() throws Exception {
        LocalAuthService auth = mock(LocalAuthService.class);
        when(auth.requireUser("alice-token"))
                .thenReturn(new LocalAuthService.AuthenticatedUser("alice", "alice@example.com", "Alice", "alice-token"));
        ContractAnalysisService analysis = mock(ContractAnalysisService.class);
        var files = mock(DocumentFileService.class);
        when(files.requireUpload("alice",FILE_ID)).thenThrow(new ResponseStatusException(HttpStatus.NOT_FOUND));
        var controller = new LocalContractFileController(auth,files,analysis,mock(DocumentDraftService.class));

        ResponseStatusException error = assertThrows(ResponseStatusException.class,
                () -> controller.analyze("Bearer alice-token", FILE_ID, "2"));

        assertEquals(HttpStatus.NOT_FOUND, error.getStatusCode());
        verifyNoInteractions(analysis);
    }

    @Test
    void analysisRejectsPathTraversal() {
        LocalAuthService auth = mock(LocalAuthService.class);
        when(auth.requireUser("alice-token"))
                .thenReturn(new LocalAuthService.AuthenticatedUser("alice", "alice@example.com", "Alice", "alice-token"));
        ContractAnalysisService analysis = mock(ContractAnalysisService.class);
        LocalContractFileController controller = controller(auth, analysis);

        ResponseStatusException error = assertThrows(ResponseStatusException.class,
                () -> controller.analyze("Bearer alice-token", "../bob/" + FILE_ID, "2"));

        assertEquals(HttpStatus.BAD_REQUEST, error.getStatusCode());
        verifyNoInteractions(analysis);
    }

    @Test
    void rejectsUnknownMismatchedAndRestrictedPurposesBeforeCallingExternalService() throws Exception {
        var auth = mock(LocalAuthService.class);
        when(auth.requireUser("token")).thenReturn(new LocalAuthService.AuthenticatedUser("alice", "a@example.com", "Alice", "token"));
        var files = mock(DocumentFileService.class);
        var analysis = mock(ContractAnalysisService.class);
        var controller = new LocalContractFileController(auth, files, analysis, mock(DocumentDraftService.class));
        var file = mock(DocumentReviewEntity.class);
        when(files.requireUpload("alice", FILE_ID)).thenReturn(file);
        var lease = new DocumentClassificationDto(DocumentType.LEASE_CONTRACT, "임대차계약서", List.of("보증금"), false, null);
        for (var id : List.of("fixedDate", "rentTransfer", "0", "registry")) {
            when(files.progress(file, null)).thenReturn(DocumentProgress.of(id, ReviewStatus.COMPLETED, lease, ReviewStatus.PENDING));
            for (String supplied : new String[]{null, "invalid", "2", id}) {
                assertThrows(ResponseStatusException.class, () -> controller.analyze("Bearer token", FILE_ID, supplied));
            }
        }
        verifyNoInteractions(analysis);
        var progress = DocumentProgress.of("2", ReviewStatus.COMPLETED, lease, ReviewStatus.PENDING);
        when(files.progress(file, null)).thenReturn(progress);
        var response = new ObjectMapper().createObjectNode().put("documentType", "임대차계약서");
        var bytes = new byte[]{37,80,68,70};
        when(files.masked("alice",FILE_ID)).thenReturn(bytes);
        when(analysis.analyze(bytes, progress)).thenReturn(response);
        assertEquals(response, controller.analyze("Bearer token", FILE_ID, "2"));
    }

    @Test
    void savedSummaryAppliesCurrentScopeWithoutAnalyzingAgain() {
        var auth = mock(LocalAuthService.class);
        when(auth.requireUser("token")).thenReturn(new LocalAuthService.AuthenticatedUser("alice","a@example.com","Alice","token"));
        var files = mock(DocumentFileService.class);
        var ai = mock(ContractAnalysisService.class);
        var saved = new ObjectMapper().createObjectNode().put("monthlyRent","50만원");
        saved.put("revisionEvidence","월\r\n세 변경").put("revision","반영 추정");
        var warnings = saved.putArray("warnings");
        warnings.addObject().put("evidence","차\n임은 매월 지급");
        warnings.addObject().put("message","월\t세 확인");
        warnings.addObject().put("message","수리비 확인");
        when(files.analysisResult("alice", FILE_ID)).thenReturn(saved);
        var controller = new LocalContractFileController(auth, files, ai, mock(DocumentDraftService.class));
        var result = controller.result("Bearer token", FILE_ID, List.of("월세"));
        assertEquals(1, result.path("warnings").size());
        assertEquals("수리비 확인", result.path("warnings").get(0).path("message").asString());
        assertFalse(result.has("revisionEvidence"));
        assertFalse(result.has("revision"));
        assertEquals("월세", result.path("excludedFields").get(0).asString());
        verifyNoInteractions(ai);
    }

    private LocalContractFileController controller(LocalAuthService auth, ContractAnalysisService analysis) {
        LocalContractFileController controller = new LocalContractFileController(auth, mock(DocumentFileService.class), analysis, mock(DocumentDraftService.class));
        return controller;
    }
}
