import test from "node:test";
import assert from "node:assert/strict";
import { draftRoute, compareFields, showValue } from "./documentReview.js";

test("신분 확인의 숫자 ID 0과 재인식 세션을 유지한다", () => {
  assert.equal(draftRoute(0,"abc"), "/api/my/contract-files/drafts?itemId=0&id=abc");
  assert.equal(draftRoute(null,null), "/api/my/contract-files/drafts");
});

test("금액 미확인과 무료를 구분하고 특약 변경을 비교한다", () => {
  const old = { depositWon:10000000, monthlyRentWon:null, specialClauses:"임차인 부담" };
  const next = { depositWon:10000000, monthlyRentWon:0, specialClauses:"임대인 부담" };
  assert.deepEqual(compareFields(old,next),["monthlyRentWon","specialClauses"]);
  assert.equal(showValue("monthlyRentWon",null),"미확인");
  assert.equal(showValue("monthlyRentWon",0),"0원");
});
