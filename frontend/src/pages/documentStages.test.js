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

test("계약서를 공유해도 확정일자 부여는 직접 확인해야 한다", () => {
  const file = verifiedFile("LEASE_CONTRACT");
  const { groups } = summarizeStages([file], { a: 2 }, { a: 2 });
  assert.equal(sharingCandidate(groups, 2), null);
  const sharing = sharingCandidate(groups, 2, ["a"]);
  const { _fileTypes, _checks } = applySharing({ ...sharing, fileIds: ["a"] }, {}, { a: 2 });
  assert.deepEqual(_fileTypes.a, [2, "fixedDate"]);
  const summary = summarizeStages([file], _fileTypes, { a: 2 }, _checks);
  assert.equal(summary.completed, 1);
  const fixed = summary.groups[2].items.find(item => item.id === "fixedDate");
  assert.equal(fixed.count, 1);
  assert.equal(fixed.checked, false);
  assert.equal(fixed.mismatch, false);
  assert.equal(summarizeStages([file], _fileTypes, { a: 2 }, { fixedDate: true }).completed, 2);
});

test("이체확인증은 선택한 용도 한 곳에만 반영한다", () => {
  for (const id of ["depositTransfer", "balanceTransfer", "rentTransfer"]) {
    const file = verifiedFile("TRANSFER_RECEIPT");
    const review = reviewForFile(file, id, policies);
    assert.equal(review.verified, id);
    assert.equal(review.canAnalyze, false);
    assert.equal(summarizeStages([file], { a: id }, { a: review.verified }).completed, 1);
  }
});

function taxSummary(types, checks = {}) {
  const files = types.map((_, fileId) => ({ fileId }));
  const result = summarizeStages(files, types, {}, restoreChecks(checks));
  assert.equal(result.total, 20);
  assert.equal(result.groups[0].items.length, 5);
  const tax = result.groups[0].items.find(item => item.id === "tax");
  assert.equal(result.completed, Number(tax.checked));
  return tax;
}

test("납세증명서 두 종류가 모두 있어야 한 항목을 완료한다", () => {
  assert.equal(taxSummary(["nationalTax", "nationalTax"]).checked, false);
  assert.equal(taxSummary(["localTax"]).checked, false);
  assert.equal(taxSummary(["nationalTax", "localTax"]).checked, true);
  assert.equal(taxSummary(["nationalTax"], { localTax: true }).checked, true);
  assert.equal(taxSummary(["nationalTax", "localTax"], { localTax: false }).checked, false);
});

test("상위 체크와 개별 해제, 기존 통합 체크 복원 및 미구분 파일 안내", () => {
  const both = changePreparation({}, "tax", true);
  assert.equal(taxSummary([], both).checked, true);
  const partial = changePreparation(both, "localTax", false);
  assert.deepEqual(taxSummary([], partial).parts.map(p => p.checked), [true, false]);
  assert.equal(taxSummary([], changePreparation(both, "tax", false)).checked, false);
  assert.equal(taxSummary([], { tax: true }).checked, true);
  assert.equal(taxSummary(["tax"]).legacyCount, 1);
  assert.equal(taxSummary(["tax"]).checked, false);
});

test("직접 체크는 양방향으로 제안하고 적용 후 독립적으로 해제한다", () => {
  for (const source of [0, "landlord"]) {
    const checks = { [source]: true };
    const initial = summarizeStages([], {}, {}, checks);
    const candidate = sharingCandidate(initial.groups, source);
    assert.equal(initial.completed, 1);
    const { _checks } = applySharing({ ...candidate, fileIds: [] }, checks, {});
    const both = summarizeStages([], {}, {}, _checks);
    assert.equal(both.completed, 2);
    assert.equal(sharingCandidate(both.groups, source), null);
    assert.equal(summarizeStages([], {}, {}, { ..._checks, [source]: false }).completed, 1);
    assert.deepEqual(checks, { [source]: true });
  }
});

test("분석된 신분증을 공유해도 원본은 하나이며 마지막 파일 삭제 시 자동 체크가 해제된다", () => {
  const files = [{ fileId: "a" }, { fileId: "b" }];
  const verified = { a: 0, b: 0 };
  const candidate = sharingCandidate(summarizeStages(files, {}, verified).groups, 0);
  const changes = applySharing({ ...candidate, fileIds: ["a", "b"] }, { landlord: false }, {});
  const saved = JSON.parse(JSON.stringify(changes));
  const summary = list => summarizeStages(list, saved._fileTypes, verified, saved._checks);
  const landlord = summary(files).groups[0].items.find(item => item.id === "landlord");
  assert.equal(landlord.count, 2);
  assert.equal(landlord.mismatch, false);
  assert.equal(summary(files).completed, 2);
  assert.equal(summary(files.slice(1)).completed, 2);
  assert.equal(summary([]).completed, 0);
});

test("다른 목적의 이체확인증과 미분류 파일은 제안하지 않는다", () => {
  const { groups } = summarizeStages([], {}, {});
  for (const id of ["depositTransfer", "balanceTransfer", "rentTransfer", null]) {
    assert.equal(sharingCandidate(groups, id), null);
  }
});
