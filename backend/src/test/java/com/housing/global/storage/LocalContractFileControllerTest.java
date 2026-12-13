/** 로컬 계약서 파일 컨트롤러 동작을 검증합니다. */
package com.housing.global.storage;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import com.housing.domain.document.service.ContractAnalysisService;
import com.housing.domain.document.service.DocumentFileService;
import com.housing.global.auth.LocalAuthService;
import java.nio.file.Files;
import java.nio.file.Path;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.http.HttpStatus;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.web.server.ResponseStatusException;

class LocalContractFileControllerTest {
    private static final String FILE_ID = "123e4567-e89b-12d3-a456-426614174000.pdf";

    @TempDir Path uploadPath;

    @Test
    void analysisRequiresLogin() {
        ContractAnalysisService analysis = mock(ContractAnalysisService.class);
        LocalContractFileController controller = controller(mock(LocalAuthService.class), analysis);

        ResponseStatusException error = assertThrows(ResponseStatusException.class,
                () -> controller.analyze(null, FILE_ID));

        assertEquals(HttpStatus.UNAUTHORIZED, error.getStatusCode());
        verifyNoInteractions(analysis);
    }

    @Test
    void analysisCannotReadAnotherUsersFile() throws Exception {
        Files.createDirectories(uploadPath.resolve("bob"));
        Files.writeString(uploadPath.resolve("bob").resolve(FILE_ID), "%PDF-1.4");
        LocalAuthService auth = mock(LocalAuthService.class);
        when(auth.requireUser("alice-token"))
                .thenReturn(new LocalAuthService.AuthenticatedUser("alice", "alice@example.com", "Alice", "alice-token"));
        ContractAnalysisService analysis = mock(ContractAnalysisService.class);
        LocalContractFileController controller = controller(auth, analysis);

        ResponseStatusException error = assertThrows(ResponseStatusException.class,
                () -> controller.analyze("Bearer alice-token", FILE_ID));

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
                () -> controller.analyze("Bearer alice-token", "../bob/" + FILE_ID));

        assertEquals(HttpStatus.BAD_REQUEST, error.getStatusCode());
        verifyNoInteractions(analysis);
    }

    private LocalContractFileController controller(LocalAuthService auth, ContractAnalysisService analysis) {
        LocalContractFileController controller = new LocalContractFileController(auth, mock(DocumentFileService.class), analysis);
        ReflectionTestUtils.setField(controller, "uploadPath", uploadPath.toString());
        return controller;
    }
}
