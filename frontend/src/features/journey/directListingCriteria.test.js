import test from "node:test";
import assert from "node:assert/strict";
import { directListingCriteria, wantsDirectListings } from "./directListingCriteria.js";

test("지역과 월세를 지정하면 기본 예산보다 현재 요청이 우선", () => {
  const request = { agent: "homes", text: "부평구에서 월세 60만 원 이하 매물 찾아줘", region: "부평구", rent_manwon: 60 };
  assert.equal(wantsDirectListings(request), true);
  const result = directListingCriteria(request, {targetRegions: [{sido: "서울", sigungu: "강남구"}], rentBudget: 40, depositBudget: 500});
  assert.deepEqual([result.region, result.budgetManwon, result.depositManwon], ["부평구", 60, 500]);
});

test("통근 요청에만 근무지 흐름을 사용", () => {
  assert.equal(wantsDirectListings({agent:"homes", text:"출근하기 편한 동네 찾아줘"}), false);
  assert.equal(wantsDirectListings({agent:"homes", text:"버스로 30분", commute_minutes:30}), false);
  assert.equal(wantsDirectListings({agent:"homes", text:"통근 시간은 상관없고 집 찾아줘"}), true);
  assert.equal(wantsDirectListings({agent:"policy", text:"월세 지원"}), false);
});
