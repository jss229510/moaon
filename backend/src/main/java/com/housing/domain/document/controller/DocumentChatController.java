package com.housing.domain.document.controller;

import com.housing.global.auth.LocalAuthService;
import java.util.List;
import java.util.Set;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;
import org.springframework.web.util.UriComponentsBuilder;
import tools.jackson.databind.JsonNode;

/** 마루 대화창의 읽기 전용 경로. 파일 다운로드나 새 분석은 전달하지 않는다. */
@RestController
@RequestMapping("/api/my/maru/contract-files")
@RequiredArgsConstructor
public class DocumentChatController {
    private final LocalAuthService auth;
    private final DocumentRiskClient client;

    private ResponseEntity<JsonNode> read(String authorization, String suffix) {
        if (authorization == null || !authorization.startsWith("Bearer "))
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED);
        String owner = auth.requireUser(authorization.substring(7)).userId();
        return client.readChat(owner, authorization, suffix);
    }

    @GetMapping
    public ResponseEntity<JsonNode> files(@RequestHeader(value="Authorization", required=false) String authorization) {
        return read(authorization, "");
    }

    @GetMapping("/checklist-status")
    public ResponseEntity<JsonNode> checklist(@RequestHeader(value="Authorization", required=false) String authorization) {
        return read(authorization, "/checklist-status");
    }

    @GetMapping("/{fileId}/analysis")
    public ResponseEntity<JsonNode> analysis(@RequestHeader(value="Authorization", required=false) String authorization,
            @PathVariable String fileId, @RequestParam(defaultValue="default") String source,
            @RequestParam(name="exclude", required=false) List<String> excluded) {
        if (!fileId.matches("[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}[.]pdf"))
            throw new ResponseStatusException(HttpStatus.NOT_FOUND);
        if (!Set.of("default","risk","summary","partial").contains(source))
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
        var path = UriComponentsBuilder.fromPath("/" + fileId + "/analysis").queryParam("source", source);
        if (excluded != null) {
            if (excluded.size() > 12 || excluded.stream().anyMatch(t -> t.isBlank() || t.length() > 40))
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
            for (String term : excluded) path.queryParam("exclude", term);
        }
        return read(authorization, path.build().encode().toUriString().replace("+", "%2B"));
    }
}
