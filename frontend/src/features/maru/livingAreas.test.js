// 생활 지역 동작을 검증합니다.
import assert from "node:assert/strict";
import test from "node:test";
import {
  conditionsCriteria, distanceKm, estimateCommuteMinutes, evaluateListing, pointInGeometry,
  rankListings, rankLivingAreas, scoreLivingArea, shortlistCandidates,
} from "./livingAreas.js";

// 경도 127.0~127.1, 위도 37.0~37.1 사각형에 가운데 구멍
const square = {
  type: "Polygon",
  coordinates: [
    [[127.0, 37.0], [127.1, 37.0], [127.1, 37.1], [127.0, 37.1], [127.0, 37.0]],
    [[127.04, 37.04], [127.06, 37.04], [127.06, 37.06], [127.04, 37.06], [127.04, 37.04]],
  ],
};

test("경계 안·밖과 구멍을 구분한다", () => {
  assert.equal(pointInGeometry([37.02, 127.02], square), true);
  assert.equal(pointInGeometry([37.05, 127.05], square), false);
  assert.equal(pointInGeometry([37.2, 127.02], square), false);
  assert.equal(pointInGeometry([37.02, 127.02], { type: "MultiPolygon", coordinates: [square.coordinates] }), true);
  assert.equal(pointInGeometry([37.02, 127.02], null), false);
});

test("통근 시간은 직선거리로 추정한다", () => {
  assert.equal(estimateCommuteMinutes(0), 8);
  assert.equal(estimateCommuteMinutes(10), 32);
  assert.ok(Math.abs(distanceKm([37, 127], [37.09, 127]) - 10) < 0.1);
});

const conditions = { dealType: "월세", roomTypes: ["원룸"], rentBudget: 50, depositBudget: 1000, maxCommute: 40 };
const listing = (id, roomType, deposit, rent, extra = {}) => ({ id, roomType, deposit, rent, maintenance: 5, walkMinutes: 5, score: 80, builtYear: 2015, ...extra });

test("이사 조건으로 매물을 평가하고 이유·미충족 항목을 남긴다", () => {
  const criteria = conditionsCriteria(conditions);
  const good = evaluateListing(listing("a", "원룸", 500, 42), criteria);
  assert.equal(good.matched, true);
  assert.ok(good.reasons.includes("월세가 한도보다 8만 원 낮아요"));
  assert.ok(good.reasons.includes("원하는 방 구조(원룸)예요"));

  const bad = evaluateListing(listing("b", "투룸", 2000, 60), criteria);
  assert.deepEqual(bad.failures, ["월세 한도 10만 원 초과", "보증금 한도 1,000만 원 초과", "원하는 방 구조와 다른 투룸"]);
  // 사용자가 조건을 끄면 그 조건은 따지지 않는다.
  assert.deepEqual(evaluateListing(listing("b", "투룸", 2000, 60), criteria, { ignore: ["rent", "room"] }).failures, ["보증금 한도 1,000만 원 초과"]);
  assert.deepEqual(evaluateListing(listing("c", "원룸", 500, 40, { maintenance: null }), criteria).warnings, ["관리비 정보가 없어요"]);
});

test("전세는 월세 한도를 보지 않는다", () => {
  const criteria = conditionsCriteria({ ...conditions, dealType: "전세", rentBudget: 10 });
  assert.equal(criteria.rentBudget, null);
  assert.equal(evaluateListing(listing("a", "원룸", 900, 80), criteria).matched, true);
});

test("조건을 모두 맞춘 매물을 먼저, 그다음 점수 순으로 정렬한다", () => {
  const criteria = conditionsCriteria(conditions);
  const ranked = rankListings([
    listing("over", "원룸", 500, 70),
    listing("ok-far", "원룸", 500, 48, { walkMinutes: 14 }),
    listing("ok-near", "원룸", 500, 40, { walkMinutes: 3 }),
  ], criteria);
  assert.deepEqual(ranked.map((entry) => entry.listing.id), ["ok-near", "ok-far", "over"]);
});

const candidate = (id, at, extra = {}) => ({ id, name: id + "권", kind: "station", at, regionKey: "경기도|평택시", ...extra });

test("생활권 점수: 통근·희망 지역·조건 일치 매물 수를 근거로 남긴다", () => {
  const criteria = conditionsCriteria(conditions);
  const context = { criteria, weights: null, workCenter: [37, 127], targetKeys: ["경기도|평택시"] };
  const near = scoreLivingArea(candidate("가까운역", [37.05, 127]), { ...context, listings: [listing("a", "원룸", 500, 40), listing("b", "투룸", 500, 40)] });
  assert.equal(near.withinCommute, true);
  assert.equal(near.matchedCount, 1);
  assert.deepEqual(near.chips.map((chip) => chip.text), ["통근 약 21분", "조건 일치 매물 1건", "희망 지역 일치"]);
  assert.match(near.reason, /희망 지역 안에서/);

  const far = scoreLivingArea(candidate("먼역", [37.3, 127], { regionKey: "경기도|안성시" }), { ...context, listings: [listing("c", "원룸", 500, 40)] });
  assert.equal(far.withinCommute, false);
  assert.match(far.reason, /허용 시간보다/);
  assert.ok(near.score > far.score);
});

test("추천 생활권은 통근 조건을 맞춘 곳부터, 서로 떨어진 곳으로 3곳을 고른다", () => {
  const area = (id, at, score, withinCommute = true) => ({ id, at, score, withinCommute, commute: 20 });
  const ranked = rankLivingAreas([
    area("A", [37, 127], 90),
    area("A-옆", [37.005, 127], 89), // A와 0.6km: 간격 조건에 걸려 건너뛴다
    area("B", [37.05, 127], 80),
    area("C", [37.1, 127], 70),
    area("먼곳", [37.2, 127], 99, false),
  ]);
  assert.deepEqual(ranked.map((item) => [item.id, item.rank]), [["A", 1], ["B", 2], ["C", 3]]);
});

test("매물을 불러오기 전 후보는 희망 지역·통근이 좋은 곳으로 추린다", () => {
  const criteria = conditionsCriteria(conditions);
  const list = shortlistCandidates([
    candidate("희망지역역", [37.05, 127]),
    candidate("다른지역역", [37.02, 127], { regionKey: "경기도|오산시" }),
    candidate("아주먼역", [37.6, 127]),
  ], { workCenter: [37, 127], targetKeys: ["경기도|평택시"], criteria }, 2);
  assert.deepEqual(list.map((item) => item.id), ["희망지역역", "다른지역역"]);
});
