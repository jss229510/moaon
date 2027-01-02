package com.housing.domain.document.controller;

import com.sun.net.httpserver.HttpServer;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.ObjectMapper;

import static org.junit.jupiter.api.Assertions.*;

class DocumentRiskClientTest {
    @Test
    void relaysIdentityAndChecksTheRequestAndJobBeforeReturning() throws Exception {
        var server = HttpServer.create(new InetSocketAddress("127.0.0.1",0),0);
        String token = UUID.randomUUID().toString();
        String file = UUID.randomUUID()+".pdf";
        UUID request = UUID.randomUUID(), job = UUID.randomUUID();
        var mapper = new ObjectMapper();
        server.createContext("/internal/ai/v1/ocr/"+file+"/risk-jobs/", ex -> {
            try (ex) {
                var headers = ex.getRequestHeaders();
                if (!("Bearer "+token).equals(headers.getFirst("Authorization"))
                        || !"user".equals(headers.getFirst("X-Authenticated-User"))
                        || !"Bearer test".equals(headers.getFirst("X-User-Authorization"))) {
                    ex.sendResponseHeaders(401,-1);
                    return;
                }
                boolean submit = "POST".equals(ex.getRequestMethod());
                if (submit) {
                    var scope = mapper.readTree(ex.getRequestBody());
                    assertEquals("보증금 말고 수리 조항만 봐줘", scope.path("userRequest").asString());
                    assertEquals("보증금", scope.at("/excludedTopics/0").asString());
                }
                var body = mapper.createObjectNode().put("request_id",request.toString())
                        .put("job_id",job.toString()).put("document_id",file)
                        .put("status",submit ? "PROCESSING" : "FAILED");
                var bytes = body.toString().getBytes(StandardCharsets.UTF_8);
                ex.sendResponseHeaders(submit ? 202 : 200,bytes.length);
                ex.getResponseBody().write(bytes);
            }
        });
        try {
            server.start();
            var client = new DocumentRiskClient(mapper,server.getAddress().getPort(),token);
            var scope = new DocumentRiskController.ReviewScope("보증금 말고 수리 조항만 봐줘", java.util.List.of("보증금"));
            assertEquals(202,client.forward("user","Bearer test",file,request,true,scope).getStatusCode().value());
            assertEquals(200,client.forward("user","Bearer test",file,job,false,null).getStatusCode().value());
            assertThrows(ResponseStatusException.class,()->client.forward("user","Bearer test",file,UUID.randomUUID(),false,null));
        } finally { server.stop(0); }
    }
}
