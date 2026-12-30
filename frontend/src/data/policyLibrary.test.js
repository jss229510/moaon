// 정책 목록 동작을 검증합니다.
import test from "node:test";
import assert from "node:assert/strict";
import { filterPolicies, policyDeadlines, safeExternalUrl } from "./policyLibraryUtils.js";

const items = [
  { id: "a", title: "월세 지원", region: "전국", category: "월세·주거비", source: "youth", status: "접수중", updatedAt: "2026-11-20" },
  { id: "b", title: "서울 이사비 지원", region: "서울", category: "이사·중개비", source: "youth", status: "마감", updatedAt: "2026-11-21" },
  { id: "c", title: "행복주택 모집", region: "경기도", category: "공공임대", source: "lh", status: "공고 확인", updatedAt: "2026-11-22" },
  { id: "d", title: "주거 상담", region: "충청북도", category: "기타 주거지원", source: "youth", status: "상시", updatedAt: "2026-11-19" },
];

test("region searches include nationwide support and normalize provincial names", () => {
  assert.deepEqual(filterPolicies(items, { region: "서울" }).map((item) => item.id), ["b", "a"]);
  assert.deepEqual(filterPolicies(items, { region: "충북" }).map((item) => item.id), ["a", "d"]);
  assert.deepEqual(filterPolicies(items, { region: "전국" }).map((item) => item.id), ["a"]);
});
test("search combines keyword, category, source and application status", () => {
  assert.deepEqual(filterPolicies(items, { keyword: "서울 지원", category: "이사·중개비", source: "youth", status: "마감" }).map((item) => item.id), ["b"]);
  assert.equal(filterPolicies(items, { keyword: "월세", source: "lh" }).length, 0);
  assert.equal(filterPolicies(items, { keyword: "없는 정책" }).length, 0);
});
test("saved filters use stable policy ids and sorting preserves source data", () => {
  assert.deepEqual(filterPolicies(items, { savedOnly: true, saved: ["a", "c"] }).map((item) => item.id), ["c", "a"]);
  assert.equal(filterPolicies(items, { savedOnly: true }).length, 0);
  assert.equal(items[0].id, "a");
});
test("official links reject executable and local URL schemes", () => {
  assert.equal(safeExternalUrl("javascript:alert(1)"), "");
  assert.equal(safeExternalUrl("data:text/html,test"), "");
  assert.equal(safeExternalUrl("https://apply.lh.or.kr/"), "https://apply.lh.or.kr/");
});

test("uses the application closing day, including leap days and year boundaries", () => {
  assert.deepEqual(policyDeadlines({ period: "20261229 ~ 20270106" }), [{ date: "2027-01-06", label: "" }]);
  assert.deepEqual(policyDeadlines({ period: "2028-02-29까지" }), [{ date: "2028-02-29", label: "" }]);
});

test("keeps different LH deadlines selectable and combines complexes that close on the same day", () => {
  const period = "단지 가\n2027.01.25 ~ 2027.01.29\n\n단지 나\n2027.01.10 ~ 2027.01.14\n\n단지 다\n2027.01.25 ~ 2027.01.29";
  assert.deepEqual(policyDeadlines({ source: "lh", period }), [
    { date: "2027-01-14", label: "단지 나" }, { date: "2027-01-29", label: "단지 가 · 단지 다" },
  ]);
});

test("does not infer application deadlines from missing, ambiguous, invalid or illustrative dates", () => {
  for (const period of ["", "상시", "예산 소진 시까지", "20270101 ~", "2027-04-07", "20270201 ~ 20270229",
    "2027.02.30 ~ 2027.03.10", "2027.01.31 ~ 2027.01.20", "20270101 ~ 20270110 (예정)"]) {
    assert.deepEqual(policyDeadlines({ period, publishedAt: "2027-01-01" }), [], period);
  }
  assert.deepEqual(policyDeadlines({ period: "20270101 ~ 20270110", example: true }), []);
});
