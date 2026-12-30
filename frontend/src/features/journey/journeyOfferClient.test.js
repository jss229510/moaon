import test from "node:test";
import assert from "node:assert/strict";
import { searchJourneyOffers, analyzeJourneyOffer, analyzeSavedHome } from "./journeyOfferClient.js";

test("지도 매물은 ID만 보내고 서버가 확인한 가격의 정책만 표시한다", async () => {
  const home = { id: "sewon", deposit: 300, rent: 30 };
  const request = async (path, options) => {
    assert.equal(path, "/api/my/maru/policies/selected-home");
    assert.deepEqual(JSON.parse(options.body), {selectedId: "sewon"});
    return {selected_property: {id: "sewon", deposit_won: 3000000, monthly_rent_won: 300000},
      policies: [{id: "p", title: "공고", eligibility: "needs_check", checks: ["월세 확인"], evidence: []}]};
  };
  assert.equal((await analyzeSavedHome(home, undefined, request))[0].eligibility, "월세 확인");
  await assert.rejects(analyzeSavedHome({...home, rent: 60}, undefined, request), /매물 정보/);
});

test("선택한 후보의 검색 요청과 ID만 전달하고 다른 매물의 분석은 표시하지 않는다", async () => {
  const session = {current: null};
  let selected, wrongPrice = false, revision = 0;
  const home = {id:"second", region:"경기도 광명시", deposit_won:12345678, monthly_rent_won:543210};
  const request = async (path, options = {}) => {
    if (path.endsWith("/first-stage-preparation")) return {status:"ready"};
    if (!path.endsWith("/journey")) return {conversation_id:"test", revision};
    const sent = JSON.parse(options.body);
    assert.equal(sent.expectedRevision, revision);
    if (sent.selectedId) selected = sent;
    else {
      assert.equal(sent.userRequest, "광명시 월세 60 이하");
      assert.deepEqual(sent.searchCriteria, {region:"경기도 광명시",rent_manwon:60});
    }
    return {conversation_id:"test", revision:++revision, request_id:sent.requestId, status:"ok",
      data: sent.selectedId ? {policies:[], selected_property:{...home, deposit_won:wrongPrice ? 1 : home.deposit_won}} :
        {candidates:[{properties:[home]}]}};
  };
  const result = await searchJourneyOffers(session, undefined, request, {text:"광명시 월세 60 이하", region:"경기도 광명시", rent_manwon:60});
  const picked = {id:home.id, agentRegion:home.region, deposit:1234.5678,rent:54.321,
    agentOffer:{conversation:result.conversation,search:result.search}};
  assert.deepEqual(await analyzeJourneyOffer(picked, undefined, request), []);
  assert.equal(selected.offerRequestId, result.search);
  assert.equal(selected.selectedId, home.id);
  assert.deepEqual(Object.keys(selected).sort(), ["expectedRevision","offerRequestId","requestId","selectedId"]);
  wrongPrice = true;
  await assert.rejects(analyzeJourneyOffer(picked, undefined, request), /매물 정보/);
});
