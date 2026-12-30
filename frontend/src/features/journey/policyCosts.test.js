import test from "node:test";
import assert from "node:assert/strict";
import { policyCosts, loanInterestEstimate } from "./policyCosts.js";

test("대출 이자 차이는 월세와 분리하며 0%와 비용 증가도 허용한다", () => {
  assert.deepEqual(loanInterestEstimate("12000000", "4", "1", "12"),
    { monthlyInterest: 10000, monthlyDifference: 30000, totalDifference: 360000 });
  assert.equal(loanInterestEstimate("12000000", "0", "3", "").monthlyDifference, -30000);
  assert.equal(loanInterestEstimate("12000000", "4", "", "12"), null);
  assert.equal(loanInterestEstimate("100000", "4", "0", "0").totalDifference, null);
});

const grant = { id: "one", monthlyWon: 200000, onceWon: 35000, months: 12, eligibilityCode: "eligible", stacking: "allowed" };

test("월세 상한과 정책별 기간을 적용하고 관리비와 일시금은 분리한다", () => {
  const second = { ...grant, id: "two", months: 2, onceWon: 0 };
  const cost = policyCosts([grant, second], 300000, 50000);
  assert.deepEqual([cost.monthly, cost.after, cost.once, cost.total], [300000, 50000, 35000, 2635000]);
});

test("미확인 금액, 명시된 0원, 관리비 누락을 구별한다", () => {
  const cost = policyCosts([{ ...grant, onceWon: null }], 300000, null);
  assert.deepEqual([cost.monthly, cost.once, cost.total, cost.after], [200000, null, null, null]);
  const once = policyCosts([{ ...grant, monthlyWon: 0, months: null }], 300000, 0);
  assert.equal(once.total, 35000);
  assert.equal(once.after, 300000);
});

test("가정값만 있는 정책은 명시한 필드만 사용하고 근거 있는 금액은 덮어쓰지 않는다", () => {
  const p = { ...grant, monthlyWon: null, months: null, eligibilityCode: "needs_check" };
  const values = { one: { monthlyWon: "50000", months: "3", onceWon: "0" } };
  const cost = policyCosts([p], 300000, 10000, values);
  assert.equal(cost.total, 185000);
  assert.equal(cost.assumed, true);
  assert.equal(policyCosts([p], 300000, 10000, { one: { monthlyWon: "-10" } }).monthly, null);
  assert.equal(policyCosts([p], 300000, 10000, { one: { monthlyWon: "10", months: "121" } }).total, null);
});

test("중복 수급 미확인·배타적 조합 및 자격 미충족은 예상액을 합산하지 않는다", () => {
  for (const stacking of ["unknown", "exclusive"]) {
    assert.equal(policyCosts([grant, { ...grant, stacking }], 300000, 50000).total, null);
  }
  assert.equal(policyCosts([{ ...grant, eligibilityCode: "ineligible" }], 300000, 50000).total, null);
  assert.equal(policyCosts([], 300000, 50000).total, null);
});
