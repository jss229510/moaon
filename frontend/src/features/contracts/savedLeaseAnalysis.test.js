import test from "node:test";
import assert from "node:assert/strict";
import { explainLease, leaseOptions, leaseQuestion } from "./savedLeaseAnalysis.js";

const question = leaseQuestion("임대차 계약서 분석결과 알려줘");
const analysis = {
  deposit: "1,000만 원", monthlyRent: "0원", period: "2027. 3. 1. ~ 2029. 2. 28.",
  summary: "임차인과 임대인의 수리비 부담 범위가 달라요.",
  warnings: [
    { message: "보증금 반환일 확인", evidence: "보증금은 퇴거일에 돌려준다." },
    { message: "수리 비용 확인", evidence: "수선비는 임차인이 부담한다." },
  ],
  revision: "일부 반영 추정", revisionEvidence: "특약 제3조",
};

test("저장 결과 요청과 신규 분석, 위험 분석, 분류, 다른 단계 요청을 구별한다", () => {
  for (const text of ["임대차 계약서 분석결과 알려줘", "월세 계약서 검토 결과를 쉽게 설명해 줘", "내 계약서 분석한 거 다시 보여줘",
    "전세계약서 요약본 좀 볼래", "저장된 임대차계약서 분석 내용을 알려주세요"]) {
    assert.deepEqual(leaseQuestion(text)?.focus, [], text);
  }
  for (const text of ["계약서 분석해줘", "계약서 새로 검토해 줘", "계약서 위험 분석 결과", "계약서 분류 결과",
    "보증금 빼고 계약서 특약만 검토해줘", "건축물대장 분석 결과", "월세 지원만 찾아줘", "보증금은 얼마야?"]) {
    assert.equal(leaseQuestion(text), null, text);
  }
  assert.equal(leaseQuestion("월세 지원만 찾아줘", question), null);
});

test("금액·기간을 보존하고 어려운 말은 설명하되 근거 문구와 원본 객체를 바꾸지 않는다", () => {
  const before = structuredClone(analysis);
  const answer = explainLease(analysis, question);
  assert.deepEqual(answer.sentences.slice(1), ["보증금은 1,000만 원입니다.", "월세는 0원입니다.", "계약기간은 2027. 3. 1. ~ 2029. 2. 28.입니다."]);
  assert.match(answer.sentences[0], /임차인\(집을 빌리는 사람\).*임대인\(집을 빌려주는 사람\)/);
  assert.equal(answer.notes[1].evidence, analysis.warnings[1].evidence);
  assert.match(answer.notes[2].message, /일부 반영 추정/);
  assert.deepEqual(analysis, before);
});

test("후속 질문과 제외 항목을 요약, 금액, 근거, 주의 사항에 함께 적용한다", () => {
  const focused = leaseQuestion("보증금 말고 수리 조항만 봐줘", question);
  assert.equal(focused.followUp, true);
  assert.deepEqual(focused.excluded, ["보증금"]);
  assert.deepEqual(explainLease(analysis, focused).notes, [analysis.warnings[1]]);
  assert.deepEqual(explainLease(analysis, leaseQuestion("월세는 얼마야?", question)).sentences, ["월세는 0원입니다."]);
  const hidden = explainLease({...analysis, summary:"보증금은 일천만 원", revisionEvidence:"임차보증금 1천만 원",
    excludedFields:["보증금"], checks:["보증금 입금 확인"]}, question);
  assert.doesNotMatch(JSON.stringify(hidden), /보증금|1,000|일천만|1천만/);
  const inherited = leaseQuestion("내 계약서 분석결과 알려줘", null, ["월세"]);
  assert.doesNotMatch(JSON.stringify(explainLease(analysis, inherited)), /월세/);
});

test("빈 값, 단위 없는 숫자, 문자열 주의 사항에 없는 금액과 안전 판정을 보태지 않는다", () => {
  const answer = explainLease({deposit:1000, monthlyRent:null, warnings:["특약 확인"], checks:["잔금일 확인"]}, question);
  assert.match(answer.sentences[0], /1,000 \(단위 미표기\)/);
  assert.match(answer.sentences[1], /저장되지 않은 값은 월세, 계약기간/);
  assert.equal(answer.notes.length, 2);
  const empty = explainLease({period:{}, warnings:[null], checks:"no", unknown:"private"}, question);
  assert.match(empty.sentences[0], /찾지 못했어요/);
  assert.doesNotMatch(JSON.stringify(empty), /private|안전|object Object/);
});

test("계약서를 다시 언급한 후속 질문은 선택을 유지하고 요약에만 있는 내용도 찾는다", () => {
  const followUp = leaseQuestion("그 계약서의 수리 비용은 어떻게 되는지 알려줘", question);
  assert.equal(followUp.followUp, true);
  const answer = explainLease({summary:"보증금은 1천만 원입니다. 수리 비용은 별도로 정합니다."}, followUp);
  assert.deepEqual(answer.sentences, ["수리 비용은 별도로 정합니다."]);
  const fields = explainLease({deposit:"보증금: 1,000만 원"}, question);
  assert.equal(fields.sentences[0], "보증금은 1,000만 원입니다.");
});

test("분류 완료된 계약 단계 임대차계약서만 고르고 판독·검토·실패를 구분한다", () => {
  const progress = { stage:"CONTRACT", itemId:"2", detailedAnalysisAllowed:true, documentTypeCode:"LEASE_CONTRACT",
    ocrStatus:"COMPLETED", classificationStatus:"COMPLETED", analysisStatus:"COMPLETED" };
  const file = overrides => ({fileId:"lease.pdf", originalName:"우리집.pdf", fields:{secret:"private"}, progress:{...progress, ...overrides}});
  for (const wrong of [{itemId:"3"}, {stage:"PRE_CONTRACT"}, {detailedAnalysisAllowed:false}, {documentTypeCode:"BUILDING_REGISTER"},
    {classificationStatus:"PENDING"}, {ocrStatus:"FAILED"}]) assert.equal(leaseOptions([file(wrong)]).ready, undefined);
  assert.match(leaseOptions([file({analysisStatus:"FAILED"})]).message, /실패/);
  assert.match(leaseOptions([file({analysisStatus:"PENDING"})]).message, /판독과 분류/);
  assert.match(leaseOptions([file({analysisStatus:"PROCESSING"})]).message, /분석하고/);
  const ready = leaseOptions([file({}), file({analysisStatus:"PENDING"})]).ready;
  assert.equal(ready.length, 1);
  assert.equal(ready[0].fields, undefined);
});
