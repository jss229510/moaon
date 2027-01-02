import test from "node:test";
import assert from "node:assert/strict";
import { applySharing, changePreparation, restoreChecks, reviewForFile, sharingCandidate, summarizeStages } from "./documentStages.js";

const policies = [
  { targets: { "2": ["LEASE_CONTRACT"] } },
  { targets: { fixedDate: ["FIXED_DATE_RECORD", "LEASE_CONTRACT"] } },
  { targets: { nationalTax: ["NATIONAL_TAX_CERTIFICATE"], localTax: ["LOCAL_TAX_CERTIFICATE"] } },
  { targets: { registry: ["REAL_ESTATE_REGISTER"] } },
  ...["depositTransfer", "balanceTransfer", "rentTransfer"].map(id => ({ targets: { [id]: ["TRANSFER_RECEIPT"] } })),
];

function verifiedFile(documentTypeCode) {
  return { fileId: "a", progress: { ocrStatus: "COMPLETED", classificationStatus: "COMPLETED",
    documentTypeCode, stage: "CONTRACT", itemId: "2", detailedAnalysisAllowed: true } };
}

test("서류 분류는 서버 코드와 사용 목적을 함께 확인한다", () => {
  const file = verifiedFile("LEASE_CONTRACT");
  assert.equal(reviewForFile(file, 2, policies).canAnalyze, true);
  assert.equal(reviewForFile(file, "fixedDate", policies).canAnalyze, false);
  assert.equal(reviewForFile(file, undefined, policies).canAnalyze, false);
  assert.equal(reviewForFile(verifiedFile("REAL_ESTATE_REGISTER"), "registry", policies).verified, "registry");
  assert.equal(reviewForFile(verifiedFile("NATIONAL_TAX_CERTIFICATE"), "localTax", policies).verified, "mismatch");
  assert.equal(reviewForFile(verifiedFile("UNKNOWN"), 2, policies).canAnalyze, false);
  file.progress.classificationStatus = "NEEDS_REVIEW";
  assert.equal(reviewForFile(file, 2, policies).verified, null);
  assert.equal(reviewForFile({ originalName: "계약서.pdf" }, 2, policies).ocr, "대기");
});

test("계약서 공유 시 원본은 하나로 유지하고 확정일자는 직접 확인한다", () => {
  const file = verifiedFile("LEASE_CONTRACT");
  const status = { items: { 2: "VERIFIED", fixedDate: "NEEDS_REVIEW" } };
  const { groups } = summarizeStages([file], { a: 2 }, {}, status);
  assert.equal(sharingCandidate(groups, 2), null);
  const sharing = sharingCandidate(groups, 2, ["a"]);
  const { _fileTypes, _checks } = applySharing({ ...sharing, fileIds: ["a"] }, {}, { a: 2 });
  assert.deepEqual(_fileTypes.a, [2, "fixedDate"]);
  assert.equal(reviewForFile(file, _fileTypes.a, policies).canAnalyze, true);
  assert.equal(reviewForFile(file, "fixedDate", policies).canAnalyze, false);
  assert.equal(reviewForFile(file, [2, "registry"], policies).canAnalyze, false);
  assert.deepEqual(_checks, {});
  const summary = summarizeStages([file], _fileTypes, { a: reviewForFile(file, _fileTypes.a, policies) }, status);
  assert.equal(summary.completed, 1);
  const fixed = summary.groups[2].items.find(item => item.id === "fixedDate");
  assert.equal(fixed.count, 1);
  assert.equal(fixed.checked, false);
  assert.equal(fixed.mismatch, false);
  assert.equal(fixed.file, file);
  assert.equal(summarizeStages([file], _fileTypes, {}, { items: { 2: "VERIFIED", fixedDate: "MANUAL" } }).completed, 2);
});

test("국세와 지방세는 업로드와 직접 체크 순서에 관계없이 합계 한 건이다", () => {
  for (const [nationalTax,localTax] of [["MANUAL","VERIFIED"],["VERIFIED","MANUAL"]]) {
    const summary = summarizeStages([],{}, {}, { items:{tax:"MANUAL"}, taxParts:{nationalTax,localTax} });
    assert.equal(summary.completed,1);
    assert.deepEqual(summary.groups[0].items.find(item => item.id === "tax").parts.map(part => part.status),
      [nationalTax,localTax]);
  }
});

test("이체확인증은 선택한 용도 한 곳에만 연결한다", () => {
  for (const id of ["depositTransfer", "balanceTransfer", "rentTransfer"]) {
    const file = verifiedFile("TRANSFER_RECEIPT");
    const review = reviewForFile(file, id, policies);
    assert.equal(review.verified, id);
    assert.equal(review.canAnalyze, false);
    const summary = summarizeStages([file], { a: id }, { a: review }, { items: { [id]: "VERIFIED" } });
    assert.equal(summary.groups.flatMap(g => g.items).filter(i => i.file).length, 1);
    assert.equal(summary.completed, 1);
  }
});

test("분류가 틀리거나 판독 전인 파일을 연결만 하면 완료로 집계하지 않는다", () => {
  const files = [verifiedFile("LEASE_CONTRACT"), { fileId: "b" }];
  const reviews = { a: reviewForFile(files[0], "registry", policies) };
  const summary = summarizeStages(files, { a: "registry", b: "building" }, reviews,
    { items: { registry: "NEEDS_REVIEW", building: "NEEDS_REVIEW" } });
  assert.equal(summary.completed, 0);
  assert.equal(summary.groups[0].items[0].mismatch, true);
  assert.equal(summary.groups[0].items[1].count, 1);
});

test("납세증명서는 한 항목으로 집계하며 직접 체크로 판독 완료된 세목을 덮어쓰지 않는다", () => {
  const summary = summarizeStages([{ fileId: "a" }, {fileId: "b"}], { a: "nationalTax", b: "tax" }, {},
    { items: { tax: "NEEDS_REVIEW" }, taxParts: { nationalTax: "VERIFIED", localTax: "EMPTY" } });
  const tax = summary.groups[0].items.find(item => item.id === "tax");
  assert.equal(summary.total, 20);
  assert.equal(summary.completed, 0);
  assert.equal(tax.legacyCount, 1);
  assert.deepEqual(tax.parts.map(p => p.checked), [true, false]);
  assert.deepEqual(changePreparation({}, "tax", true, tax.parts), { localTax: true });
  assert.deepEqual(changePreparation({ nationalTax: true }, "tax", false, tax.parts),
    { nationalTax: true, localTax: false });
  assert.deepEqual(restoreChecks({ tax: true }), { nationalTax: true, localTax: true });
  assert.deepEqual(changePreparation(restoreChecks({ tax: true }), "localTax", false),
    { nationalTax: true, localTax: false });
  assert.equal(summarizeStages([], {}, {}, { items: { tax: "MANUAL" },
    taxParts: { nationalTax: "MANUAL", localTax: "MANUAL" } }).completed, 1);
});

test("직접 체크는 양방향으로 제안하고 적용 후 독립적으로 해제한다", () => {
  for (const source of [0, "landlord"]) {
    const checks = { [source]: true };
    const initial = summarizeStages([], {}, {}, { items: { [source]: "MANUAL" } });
    const candidate = sharingCandidate(initial.groups, source);
    assert.equal(initial.completed, 1);
    const { _checks } = applySharing({ ...candidate, fileIds: [] }, checks, {});
    assert.deepEqual(_checks, { 0: true, landlord: true });
    const both = summarizeStages([], {}, {}, { items: { 0: "MANUAL", landlord: "MANUAL" } });
    assert.equal(both.completed, 2);
    assert.equal(sharingCandidate(both.groups, source), null);
    assert.equal(changePreparation(_checks, source, false)[candidate.target.id], true);
    assert.deepEqual(checks, { [source]: true });
  }
});

test("분석된 신분증을 공유해도 직접 체크 값은 유지되고 마지막 파일 삭제 후 연결이 사라진다", () => {
  const files = [{ fileId: "a" }, { fileId: "b" }];
  const candidate = sharingCandidate(summarizeStages(files, {}, {}).groups, 0);
  const changes = applySharing({ ...candidate, fileIds: ["a", "b"] }, { landlord: false }, {});
  const saved = JSON.parse(JSON.stringify(changes));
  assert.deepEqual(saved._checks, { landlord: false });
  const summary = list => summarizeStages(list, saved._fileTypes, {}, { items: list.length ? { 0: "VERIFIED", landlord: "VERIFIED" } : {} });
  const landlord = summary(files).groups[0].items.find(item => item.id === "landlord");
  assert.equal(landlord.count, 2);
  assert.equal(landlord.mismatch, false);
  assert.equal(summary(files).completed, 2);
  assert.equal(summary(files.slice(1)).completed, 2);
  assert.equal(summary([]).completed, 0);
  assert.equal(summary([]).groups[0].items.find(item => item.id === "landlord").count, 0);
});

test("다른 목적의 이체확인증과 미분류 파일은 제안하지 않는다", () => {
  const { groups } = summarizeStages([], {}, {});
  for (const id of ["depositTransfer", "balanceTransfer", "rentTransfer", null]) {
    assert.equal(sharingCandidate(groups, id), null);
  }
});
