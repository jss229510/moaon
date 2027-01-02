import test from "node:test";
import assert from "node:assert/strict";
import { checklistChoices, draftRoute, compareFields, showValue } from "./documentReview.js";

test("서류별로 허용된 목적만 남기고 계약서의 확정일자 공유는 별도로 처리한다", () => {
  const items = [0, "landlord", 2, "fixedDate", "nationalTax", "localTax", "depositTransfer", "balanceTransfer", "rentTransfer"].map(id => ({ id }));
  const policies = [{ targets: { 0:["IDENTITY_DOCUMENT"], landlord:["IDENTITY_DOCUMENT"], 2:["LEASE_CONTRACT"],
    fixedDate:["FIXED_DATE_RECORD","LEASE_CONTRACT"], nationalTax:["NATIONAL_TAX_CERTIFICATE"], localTax:["LOCAL_TAX_CERTIFICATE"],
    depositTransfer:["TRANSFER_RECEIPT"], balanceTransfer:["TRANSFER_RECEIPT"], rentTransfer:["TRANSFER_RECEIPT"] } }];
  const ids = code => checklistChoices(code, items, policies).map(item => item.id);
  assert.deepEqual(ids("IDENTITY_DOCUMENT"), [0, "landlord"]);
  assert.deepEqual(ids("LEASE_CONTRACT"), [2]);
  assert.deepEqual(ids("FIXED_DATE_RECORD"), ["fixedDate"]);
  assert.deepEqual(ids("NATIONAL_TAX_CERTIFICATE"), ["nationalTax"]);
  assert.deepEqual(ids("LOCAL_TAX_CERTIFICATE"), ["localTax"]);
  assert.deepEqual(ids("TRANSFER_RECEIPT"), ["depositTransfer", "balanceTransfer", "rentTransfer"]);
  assert.deepEqual(ids("UNKNOWN"), []);
});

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
