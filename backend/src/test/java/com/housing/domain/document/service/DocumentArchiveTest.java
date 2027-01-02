package com.housing.domain.document.service;

import com.housing.domain.document.service.DocumentDraftService.*;
import com.housing.domain.document.enums.*;
import com.housing.domain.document.repository.ChecklistItemRepository;
import com.housing.domain.user.entity.UserEntity;
import com.housing.domain.user.repository.UserRepository;
import com.housing.global.auth.LocalAuthService;
import java.util.*;
import java.nio.file.*;
import java.io.ByteArrayInputStream;
import org.junit.jupiter.api.*;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.context.WebApplicationContext;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;
import static org.junit.jupiter.api.Assertions.*;

@SpringBootTest(properties = "app.document.warmup-enabled=false")
@Transactional
class DocumentArchiveTest {
    @Autowired UserRepository users;
    @Autowired PasswordEncoder encoder;
    @Autowired DocumentFileService files;
    @Autowired DocumentRiskStore risk;
    @Autowired ChecklistItemRepository checklist;
    @Autowired ObjectMapper mapper;
    @Autowired WebApplicationContext context;
    @Autowired LocalAuthService auth;
    private static final byte[] MASKED = "%PDF-1.7 masked test".getBytes();

    @Test
    void checklistUsesOwnedOcrAndRestoresManualChecksAfterLastDeletion() throws Exception {
        var mvc = MockMvcBuilders.webAppContextSetup(context).build();
        String owner = user(), other = user();
        String token = "Bearer " + auth.login(owner,"test-only").token();
        String path = "/api/my/contract-files/checklist-status";
        mvc.perform(put("/api/my/state/documents").header("Authorization",token)
                .contentType(MediaType.APPLICATION_JSON).content("""
                    {"_checks":{"building":true,"registry":false},"_fileTypes":{"fake.pdf":"registry"}}
                    """)).andExpect(status().isOk());
        mvc.perform(get(path).header("Authorization",token)).andExpect(status().isOk())
                .andExpect(jsonPath("$.items.building").value("MANUAL"))
                .andExpect(jsonPath("$.items.registry").value("EMPTY"));
        var type = DocumentDraftService.classify("건축물대장 주용도 건축면적");
        var draft = new Draft("draft",0,null,type,Map.of(),MASKED);
        var confirm = new Confirmation("draft",0,true,Map.of(),null);
        var first = files.archive(owner,draft,confirm);
        var second = files.archive(owner,draft,confirm);
        files.removeRecord(owner,first.getStoredFileName());
        mvc.perform(get(path).header("Authorization",token)).andExpect(status().isOk())
                .andExpect(jsonPath("$.items.building").value("VERIFIED"));
        mvc.perform(get(path).header("Authorization","Bearer "+auth.login(other,"test-only").token()))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items.building").value("EMPTY"));
        files.removeRecord(owner,second.getStoredFileName());
        mvc.perform(get(path).header("Authorization",token)).andExpect(status().isOk())
                .andExpect(jsonPath("$.items.building").value("MANUAL"));
    }

    String user() {
        String id = "test-"+UUID.randomUUID().toString().substring(0,12);
        users.saveAndFlush(UserEntity.builder().loginId(id).email(id+"@example.invalid")
                .password(encoder.encode("test-only")).nickname("Test").build());
        return id;
    }

    @Test
    void riskInputRequiresOwnershipAndCurrentTargetAndOnlyProvidesEvidenceWhenRequested() throws Exception {
        var mvc = MockMvcBuilders.webAppContextSetup(context).build();
        String owner = user(), other = user();
        String token = "Bearer " + auth.login(owner,"test-only").token();
        String otherToken = "Bearer " + auth.login(other,"test-only").token();
        var type = DocumentDraftService.classify("주택임대차표준계약서 보증금 차임");
        var values = Map.of("specialClauses","도배 비용은 임차인이 부담한다.");
        var file = files.archive(owner,new Draft("draft",0,"2",type,values,MASKED),
                new Confirmation("draft",0,true,values,null));
        String path = "/api/my/contract-files/"+file.getStoredFileName()+"/risk-input";
        mvc.perform(get(path).header("Authorization",otherToken)).andExpect(status().isNotFound());
        mvc.perform(get(path).header("Authorization",token)).andExpect(status().isOk())
                .andExpect(jsonPath("$.upload.fields").doesNotExist())
                .andExpect(jsonPath("$.upload.verification.confirmed").value(true));
        mvc.perform(get(path).param("evidence","true").header("Authorization",token))
                .andExpect(status().isOk()).andExpect(jsonPath("$.owner").value(owner))
                .andExpect(jsonPath("$.upload.fields.specialClauses").value(values.get("specialClauses")))
                .andExpect(jsonPath("$.upload.originalName").doesNotExist());
        mvc.perform(put("/api/my/state/documents").header("Authorization",token)
                .contentType(MediaType.APPLICATION_JSON).content("{}")).andExpect(status().isOk());
        mvc.perform(get(path).header("Authorization",token)).andExpect(status().isConflict());
    }

    @Test
    void chatReadsOnlyOwnedCompletedLeaseFromChecklistWithoutRerunningAnalysis() throws Exception {
        var mvc = MockMvcBuilders.webAppContextSetup(context).build();
        String owner = user(), other = user();
        String token = "Bearer " + auth.login(owner, "test-only").token();
        String stranger = "Bearer " + auth.login(other, "test-only").token();
        String path = "/api/my/contract-files";
        var type = DocumentDraftService.classify("주택임대차표준계약서\n보증금\n차임");
        var file = files.archive(owner, new Draft("draft", 0, "2", type, Map.of(), MASKED),
                new Confirmation("draft", 0, true, Map.of(), null));
        var item = checklist.findAllByDocumentReviewIdOrderByDisplayOrderAsc(file.getId()).get(0);
        var detail = path + "/" + file.getStoredFileName() + "/analysis";
        var result = """
                {"deposit":"1,000만 원","monthlyRent":"55만 원","warnings":[{"message":"수리비 확인","evidence":"수리 특약"}]}
                """;
        item.review("COMPLETED", result);
        checklist.saveAndFlush(item);
        mvc.perform(get(path).header("Authorization", token)).andExpect(status().isOk())
                .andExpect(jsonPath("$[0].progress.analysisStatus").value("COMPLETED"))
                .andExpect(jsonPath("$[0].analysisResult").doesNotExist());
        mvc.perform(get(detail).header("Authorization", token)).andExpect(status().isOk())
                .andExpect(jsonPath("$.deposit").value("1,000만 원"))
                .andExpect(jsonPath("$.warnings[0].message").value("수리비 확인"));
        mvc.perform(get(path).header("Authorization", stranger)).andExpect(jsonPath("$.length()").value(0));
        mvc.perform(get(detail).header("Authorization", stranger)).andExpect(status().isNotFound());
        mvc.perform(get(detail)).andExpect(status().isUnauthorized());
        item.review("PROCESSING", result);
        checklist.saveAndFlush(item);
        mvc.perform(get(detail).header("Authorization", token)).andExpect(status().isNotFound());
    }

    @Test
    void riskAndLegacySummarySurviveRetryAndPartialReview() throws Exception {
        var mvc = MockMvcBuilders.webAppContextSetup(context).build();
        String owner = user(), other = user();
        var type = DocumentDraftService.classify("주택임대차표준계약서\n보증금\n차임");
        String clause = "수리비는 임차인이 전액 부담한다.";
        var values = Map.of("specialClauses",clause,"monthlyRentWon","550000","maintenanceFeeWon","100000");
        var row = files.archive(owner,new Draft("d",0,"2",type,values,MASKED),new Confirmation("d",0,true,values,null));
        String id = row.getStoredFileName();
        files.finishAnalysis(owner,id,ReviewStatus.COMPLETED,mapper.createObjectNode().put("summary","기존 요약"));
        var job = UUID.randomUUID();
        assertTrue(risk.begin(owner,id,job,true));
        assertFalse(risk.begin(owner,id,job,true));
        assertEquals("PROCESSING",risk.ticket(owner,id,job).path("status").asString());
        var report = mapper.createObjectNode().put("summary","전체 검토").put("partial",false);
        report.putArray("checks");
        report.putArray("findings").addObject().put("topic","수리").put("level","HIGH_RISK")
                .put("ruleId","CONTRACT_001").put("start",0).put("end",clause.length())
                .put("suggestion","비용 부담자를 구분해 주세요.").putArray("missing");
        risk.finish(owner,id,job,report);
        checklist.flush();
        assertEquals("650,000원",files.analysisResult(owner,id).path("monthlyTotal").asString());
        assertEquals(clause,risk.ticket(owner,id,job).at("/result/warnings/0/evidence").asString());
        assertEquals("기존 요약",files.analysisResult(owner,id,"summary").path("summary").asString());
        files.finishAnalysis(owner,id,ReviewStatus.COMPLETED,mapper.createObjectNode().put("summary","다시 요약"));
        var partial = UUID.randomUUID();
        risk.begin(owner,id,partial,true);
        risk.finish(owner,id,partial,report.put("partial",true).put("summary","수리만"));
        assertFalse(files.analysisResult(owner,id,"partial").has("monthlyRent"));
        var retry = UUID.randomUUID();
        risk.begin(owner,id,retry,true);
        risk.finish(owner,id,job,report);
        risk.finish(owner,id,retry,null);
        assertEquals("FAILED",risk.ticket(owner,id,retry).path("status").asString());
        assertEquals("전체 검토",files.analysisResult(owner,id).path("summary").asString());
        assertEquals(1,checklist.findAllByDocumentReviewIdOrderByDisplayOrderAsc(row.getId()).size());
        String path = "/api/my/contract-files/"+id+"/analysis";
        String token = "Bearer "+auth.login(owner,"test-only").token();
        mvc.perform(get(path).param("source","summary").header("Authorization",token))
                .andExpect(status().isOk()).andExpect(jsonPath("$.summary").value("다시 요약"));
        mvc.perform(get(path).param("source","risk").header("Authorization",token))
                .andExpect(status().isOk()).andExpect(jsonPath("$.summary").value("전체 검토"));
        mvc.perform(get(path).header("Authorization","Bearer "+auth.login(other,"test-only").token()))
                .andExpect(status().isNotFound());
    }

    @Test
    void propertyRiskIsPersistedAndReadWithItsOwnEvidence() throws Exception {
        String owner = user();
        var mvc = MockMvcBuilders.webAppContextSetup(context).build();
        String token = "Bearer "+auth.login(owner,"test-only").token();
        for (String item : List.of("registry","building")) {
            boolean registry = item.equals("registry");
            String text = registry ? "근저당권설정" : "위반건축물";
            var type = DocumentDraftService.classify(registry ? "등기사항전부증명서 갑구 을구" : "건축물대장 주용도 건축면적");
            var file = files.archive(owner,new Draft("d",0,item,type,Map.of(),MASKED,List.of(new Observation(1,7,text))),
                    new Confirmation("d",0,true,Map.of(),null));
            String id = file.getStoredFileName();
            UUID job = UUID.randomUUID();
            risk.begin(owner,id,job,true);
            var report = mapper.createObjectNode().put("summary","검토").put("partial",false);
            report.putArray("checks").add("원본 확인");
            report.putArray("findings").addObject().put("topic",text).put("level","CAUTION").put("observed",text)
                    .put("ruleId",registry?"REGISTRY_001":"BUILDING_001").put("page",1).put("line",7).putArray("missing");
            risk.finish(owner,id,job,report);
            checklist.flush();
            assertEquals(ReviewStatus.COMPLETED,files.uploadProgress(List.of(file),files.targets(owner)).get(file.getId()).analysisStatus());
            mvc.perform(get("/api/my/contract-files/"+id+"/analysis").header("Authorization",token))
                    .andExpect(status().isOk()).andExpect(jsonPath("$.warnings[0].evidence").value("1쪽 7줄 · "+text))
                    .andExpect(jsonPath("$.observations[0].text").value(text));
        }
    }

    @Test
    void storesConfirmedCopyAndKeepsHistoryIsolated() {
        String owner = user(), stranger = user();
        var type = DocumentDraftService.classify("주택임대차표준계약서\n보증금\n차임");
        var draft = new Draft("draft",2,"2",type,Map.of("monthlyRentWon","50000"),MASKED);
        var confirm = new Confirmation("draft",2,true,Map.of("monthlyRentWon","500000"),null);
        var first = files.archive(owner,draft,confirm);
        var id = first.getStoredFileName();
        assertEquals("monthlyRentWon",files.details(first).at("/verification/correctedFields/0").asString());
        assertEquals(500000L,files.details(first).at("/fields/monthlyRentWon").asLong());
        assertArrayEquals(MASKED,files.masked(owner,id));
        assertThrows(ResponseStatusException.class,()->files.masked(stranger,id));
        assertTrue(files.progress(first,files.targets(owner)).canAnalyzeLease());
        files.finishAnalysis(owner,id,ReviewStatus.COMPLETED,mapper.createObjectNode().put("deposit","100"));
        assertEquals("100",files.analysisResult(owner,id).get("deposit").asString());
        files.updateStatus(owner,id,"REVISION_REQUESTED","수리비 부담 범위를 명확히 해 주세요.");
        var revision = new Confirmation("draft",2,true,confirm.fields(),id);
        assertThrows(ResponseStatusException.class,()->files.archive(stranger,draft,revision));
        var revised = files.archive(owner,draft,revision);
        assertEquals(first.getId(),revised.getPreviousDocumentId());
        assertEquals("수리비 부담 범위를 명확히 해 주세요.",files.revisionContext(owner,revised).get("requestedChange").asString());
        assertEquals("REVISED",revised.getReviewStatus());
        assertThrows(ResponseStatusException.class,()->files.removeRecord(owner,id));
        assertEquals(2,files.listUploads(owner).size());
        assertArrayEquals(MASKED,files.masked(owner,id));
    }

    @Test
    void onlyConfirmedPropertyEvidenceReachesOwner() throws Exception {
        String owner = user(), other = user();
        var mvc = MockMvcBuilders.webAppContextSetup(context).build();
        String token = "Bearer "+auth.login(owner,"test-only").token();
        for (String item : List.of("registry","building")) {
            boolean registry = item.equals("registry");
            String text = registry ? "근저당권설정" : "위반건축물";
            var type = DocumentDraftService.classify(registry ? "등기사항전부증명서 갑구 을구" : "건축물대장 주용도 건축면적");
            var draft = new Draft("draft",0,item,type,Map.of(),MASKED,List.of(
                    new Observation(1,4,text),new Observation(1,5,"성명 테스트"),
                    new Observation(1,7,registry ? "위반건축물" : "압류"), new Observation(0,4,text)));
            assertFalse(mapper.valueToTree(draft).has("observations"));
            assertThrows(ResponseStatusException.class,()->files.archive(owner,draft,
                    new Confirmation("draft",0,false,Map.of(),null)));
            var row = files.archive(owner,draft,new Confirmation("draft",0,true,Map.of(),null));
            var saved = files.details(row).path("observations");
            assertEquals(1,saved.size());
            assertEquals(text,saved.get(0).path("text").asString());
            assertEquals(4,saved.get(0).path("line").asInt());
            assertThrows(ResponseStatusException.class,()->files.requireUpload(other,row.getStoredFileName()));
        }
        mvc.perform(get("/api/my/contract-files").header("Authorization",token))
                .andExpect(status().isOk()).andExpect(jsonPath("$[0].observations[0].page").value(1))
                .andExpect(jsonPath("$[1].observations[0].line").value(4));
    }

    @Test
    void revisionNeedsAnExactQuoteFromTheCorrectedContract() {
        var data = mapper.createObjectNode();
        data.putObject("after").put("specialClauses","수리 비용은 임대인이 부담한다.");
        var result = mapper.createObjectNode().put("revision","반영 추정").put("revisionEvidence","임대인이 부담한다.");
        ContractAnalysisService.verifyRevision(result,data);
        assertEquals("반영 추정",result.path("revision").asString());
        result.put("revisionEvidence","임차인이 부담한다.");
        ContractAnalysisService.verifyRevision(result,data);
        assertEquals("확인 필요",result.path("revision").asString());
        assertFalse(result.has("revisionEvidence"));
    }

    @Test
    void validatesCorrectionsAndBindsRetriesToTheOwnerAndFile() throws Exception {
        for (String raw : List.of("010-1234-1234","주민번호 000000-0000000","이메일 aa@example.invalid","계좌번호 123-456"))
            assertThrows(ResponseStatusException.class,()->DocumentDraftService.checked("specialClauses",raw));
        var service = new DocumentDraftService(mapper,"unused",new DocumentModelWarmup(false)) {
            @Override JsonNode recognize(byte[] bytes, int retry) {
                return mapper.createObjectNode().put("pdf",Base64.getEncoder().encodeToString(MASKED))
                        .put("text","주택임대차표준계약서 보증금 차임");
            }
        };
        try {
            var id = service.read("alice","2",null,new ByteArrayInputStream(MASKED)).id();
            assertThrows(ResponseStatusException.class,()->service.read("bob","2",id,new ByteArrayInputStream(MASKED)));
            assertThrows(ResponseStatusException.class,()->service.read("alice","2",id,new ByteArrayInputStream(new byte[]{1})));
            for (int i=1;i<=3;i++) assertEquals(i,service.read("alice","2",id,new ByteArrayInputStream(MASKED)).retryCount());
            assertEquals(429,assertThrows(ResponseStatusException.class,()->service.read("alice","2",id,new ByteArrayInputStream(MASKED))).getStatusCode().value());
            assertThrows(ResponseStatusException.class,()->service.confirm("alice",new Confirmation(id,0,true,Map.of(),null),Draft::id));
            service.cancel("alice",id);
            assertThrows(ResponseStatusException.class,()->service.confirm("alice",new Confirmation(id,3,true,Map.of(),null),Draft::id));
        } finally { service.shutdown(); }
    }

    @Test
    void discardInconsistentDetailsWithoutLosingAllowedMention() {
        for (Detail detail : List.of(new Detail("B",1,"2026-02-29",null,null,null),
                new Detail("private",1,"2026-01-01",null,null,null),
                new Detail("B",2,"2026-01-01",2000L,1,null),
                new Detail(null,null,null,null,null,"MARK"))) {
            var obs = new Observation(1,2,"근저당권설정",detail);
            assertFalse(mapper.valueToTree(obs).has("detail"));
        }
    }

    @Test
    @EnabledIfEnvironmentVariable(named="MOAON_SYNTHETIC_PROPERTY",matches=".+")
    void confirmedPropertyPdfThroughHttp() throws Exception {
        var mvc = MockMvcBuilders.webAppContextSetup(context).build();
        String owner = user(), base = "/api/my/contract-files";
        String token = "Bearer "+auth.login(owner,"test-only").token();
        for (String folder : List.of("register","ledger")) {
            String item = folder.equals("register") ? "registry" : "building";
            byte[] source = Files.readAllBytes(Path.of(System.getenv("MOAON_SYNTHETIC_PROPERTY"),folder,folder+".pdf"));
            var read = mvc.perform(post(base+"/drafts").param("itemId",item).header("Authorization",token)
                    .contentType(MediaType.APPLICATION_OCTET_STREAM).content(source)).andExpect(status().isOk())
                    .andExpect(jsonPath("$.observations").doesNotExist()).andReturn();
            var draft = mapper.readTree(read.getResponse().getContentAsByteArray());
            var request = mapper.createObjectNode().put("id",draft.path("id").asString()).put("retryCount",0).put("confirmed",true);
            request.set("fields",draft.path("fields"));
            mvc.perform(post(base+"/confirm").header("Authorization",token)
                    .contentType(MediaType.APPLICATION_JSON).content(request.toString())).andExpect(status().isOk())
                    .andExpect(jsonPath("$.progress.itemId").value(item))
                    .andExpect(jsonPath("$.progress.stage").value("PRE_CONTRACT"))
                    .andExpect(jsonPath("$.progress.detailedAnalysisAllowed").value(true))
                    .andExpect(jsonPath("$.verification.confirmed").value(true))
                    .andExpect(jsonPath("$.observations[0].page").isNumber())
                    .andExpect(jsonPath("$.observations[0].line").isNumber())
                    .andExpect(jsonPath("$.observations[0].text").isString())
                    .andExpect(jsonPath(folder.equals("register") ?
                            "$.observations[*].detail.rank" : "$.observations[*].detail.event").isNotEmpty())
                    .andExpect(jsonPath("$.observations[*].detail.x").doesNotExist());
        }
    }

    @Test
    @EnabledIfEnvironmentVariable(named="MOAON_SYNTHETIC_LEASE_0008",matches=".+")
    void localRecognitionThroughHttp() throws Exception {
        var mvc = MockMvcBuilders.webAppContextSetup(context).build();
        String owner = user(), base="/api/my/contract-files";
        String token = "Bearer "+auth.login(owner,"test-only").token();
        byte[] source = Files.readAllBytes(Path.of(System.getenv("MOAON_SYNTHETIC_LEASE_0008")));
        var read = mvc.perform(post(base+"/drafts?itemId=2").header("Authorization",token)
                .contentType(MediaType.APPLICATION_OCTET_STREAM).content(source)).andExpect(status().isOk())
                .andExpect(jsonPath("$.fields.monthlyRentWon").value("550000")).andReturn();
        assertTrue(files.listUploads(owner).isEmpty());
        var draft = mapper.readTree(read.getResponse().getContentAsByteArray());
        var fields = draft.path("fields");
        assertEquals("45000000",fields.path("depositWon").asString());
        assertEquals("100000",fields.path("maintenanceFeeWon").asString());
        assertEquals("2027-08-08",fields.path("startDate").asString());
        assertEquals("2028-08-07",fields.path("endDate").asString());
        String clauses = fields.path("specialClauses").asString();
        assertEquals(5,clauses.lines().count());
        assertTrue(clauses.contains("주차비는 월 60,000원"));
        assertFalse(clauses.contains("차임을 연체"));
        var request = mapper.createObjectNode().put("id",draft.get("id").asString()).put("retryCount",0).put("confirmed",true);
        request.set("fields",draft.get("fields"));
        var stored = mvc.perform(post(base+"/confirm").header("Authorization",token)
                .contentType(MediaType.APPLICATION_JSON).content(request.toString())).andExpect(status().isOk())
                .andExpect(jsonPath("$.progress.documentTypeCode").value("LEASE_CONTRACT")).andReturn();
        String fileId = mapper.readTree(stored.getResponse().getContentAsByteArray()).get("fileId").asString();
        String again = "Bearer "+auth.login(owner,"test-only").token();
        byte[] data = mvc.perform(get(base+"/"+fileId+"?download=true").header("Authorization",again))
                .andExpect(status().isOk()).andExpect(content().contentType(MediaType.APPLICATION_PDF))
                .andReturn().getResponse().getContentAsByteArray();
        assertFalse(Arrays.equals(data,source));
        assertArrayEquals(Base64.getDecoder().decode(draft.get("pdf").asString()),data);
    }
}
