// 추천 매물 동작을 검증합니다.
import assert from "node:assert/strict";
import test from "node:test";
import { areaLocation, pickRecommendedListings } from "./recommendListings.js";

const listing = (id, roomType, deposit, rent, maintenance = 5) => ({ id, title: id, roomType, deposit, rent, maintenance, area: 20 });
const listings = [
  listing("투룸-싼", "투룸", 500, 40),
  listing("원룸-비쌈", "원룸", 500, 60),
  listing("원룸-적당", "원룸", 500, 45),
  listing("원룸-보증금초과", "원룸", 3000, 35),
  listing("오피스텔", "오피스텔", 1000, 48),
];
const ids = picks => picks.map(entry => entry.listing.id);

test("예산·보증금·방 구조가 모두 맞는 매물을 월 지출이 낮은 순으로 고른다", () => {
  const picks = pickRecommendedListings(listings, { lease: "월세", room: "원룸", budget: 50, deposit: 1000 });
  assert.deepEqual(ids(picks), ["원룸-적당", "오피스텔"]);
  assert.ok(picks.every(entry => entry.note.includes("조건에 맞아요")));
});

test("조건에 맞는 매물이 모자라면 조건을 풀어 채우고 이유를 남긴다", () => {
  const picks = pickRecommendedListings(listings, { lease: "월세", room: "투룸", budget: 42, deposit: 1000 });
  // 예산 안의 투룸은 1곳뿐이고, 예산 안의 다른 방도 없어 남은 매물 중 월 지출이 가장 낮은 곳을 채운다.
  assert.deepEqual(ids(picks), ["투룸-싼", "원룸-보증금초과"]);
  assert.match(picks[0].note, /조건에 맞아요/);
  assert.match(picks[1].note, /예산을 넘는 매물/);
});

test("오피스텔을 고르면 오피스텔 매물을 먼저 고르고, 다른 매물은 왜 다른지 알려준다", () => {
  const picks = pickRecommendedListings(listings, { lease: "월세", building: "오피스텔", room: "원룸", budget: 50, deposit: 1000 });
  assert.equal(picks[0].listing.id, "오피스텔");
  assert.equal(picks[1].note, "마루 추천 · 예산 이내지만 오피스텔이 아닌 투룸이에요");
  const rooms = pickRecommendedListings(listings, { lease: "월세", room: "투룸", budget: 50, deposit: 1000 });
  assert.equal(rooms[1].note, "마루 추천 · 예산 이내지만 원하는 방 구조(투룸)와 다른 원룸이에요");
});

test("전세는 지도 매물이 월세뿐이라 안내 문구를 붙인다", () => {
  const picks = pickRecommendedListings(listings, { lease: "전세", budget: 15000 });
  assert.equal(picks.length, 2);
  assert.match(picks[0].note, /전세 매물 정보가 없어/);
});

test("저장한 동네 좌표를 쓰고, 없으면 마루 동네 데이터에서 찾는다", () => {
  assert.deepEqual(areaLocation({ city: "부산", name: "우동", at: [1, 2] }).lat, 1);
  const found = areaLocation({ city: "전주", name: "덕진동" });
  assert.equal(found.query, "전주 덕진동");
  assert.ok(Math.abs(found.lat - 35.8532) < 1e-6);
  assert.equal(areaLocation({ city: "없는도시", name: "없는동" }), null);
});

test("마루 매물 찾기 샘플은 임대·건물·방·예산·보증금·월 지출 상한을 모두 지킨다", async () => {
  const { getMaruListings, MARU_LISTING_COUNT } = await import("./recommendListings.js");
  const location = { lat: 35.1638, lng: 129.146, address: "부산 우동", query: "부산 우동", placeName: "우동" };
  const cases = [];
  for (const building of ["상관없음", "아파트", "빌라", "오피스텔", "단독·다가구"])
    for (const room of ["상관없음", "원룸", "1.5룸", "투룸"]) {
      cases.push({ lease: "월세", building, room, budgetManwon: 55, depositManwon: 700, monthlyCostLimitWon: 620000 });
      cases.push({ lease: "월세", building, room, budgetManwon: 70, depositManwon: null, monthlyCostLimitWon: null });
      cases.push({ lease: "전세", building, room, budgetManwon: 18000, depositManwon: null, monthlyCostLimitWon: 120000 });
    }
  for (const criteria of cases) {
    const items = getMaruListings(location, { city: "부산", neighborhood: "우동", ...criteria });
    assert.equal(items.length, MARU_LISTING_COUNT);
    for (const item of items) {
      assert.equal(item.lease, criteria.lease);
      if (criteria.building !== "상관없음") assert.equal(item.buildingType, criteria.building);
      if (criteria.room !== "상관없음") assert.equal(item.roomType, criteria.room);
      if (criteria.lease === "전세") {
        assert.equal(item.rent, 0);
        assert.ok(item.deposit <= criteria.budgetManwon);
      } else {
        assert.ok(item.rent >= 1 && item.rent <= criteria.budgetManwon);
        if (criteria.depositManwon != null) assert.ok(item.deposit <= criteria.depositManwon);
      }
      if (criteria.monthlyCostLimitWon != null) assert.ok((item.rent + item.maintenance) * 10_000 <= criteria.monthlyCostLimitWon);
      assert.ok(!item.options.includes("역세권")); // 역까지 거리는 지하철역 검색 결과로만 보여준다
    }
    // 같은 조건이면 항상 같은 매물(시드 고정)
    assert.deepEqual(getMaruListings(location, { city: "부산", neighborhood: "우동", ...criteria }), items);
  }
});

test("월 지출 상한이 너무 낮거나 예산이 없으면 만들지 않는다", async () => {
  const { getMaruListings } = await import("./recommendListings.js");
  const location = { lat: 35.1638, lng: 129.146, address: "부산 우동", query: "부산 우동", placeName: "우동" };
  assert.deepEqual(getMaruListings(location, { lease: "월세", budgetManwon: 50, monthlyCostLimitWon: 10000 }), []);
  assert.deepEqual(getMaruListings(location, { lease: "월세", budgetManwon: null }), []);
});

test("샘플 매물을 생활환경 점수로 순위화하고, 동점이면 월 지출·보증금 순으로 정한다", async () => {
  const { rankMaruListings, lifestyleItemScore } = await import("./recommendListings.js");
  assert.equal(lifestyleItemScore(5, 5), 100);
  assert.equal(lifestyleItemScore(10, 5), 50); // 5분 목표 → 15분에서 0점
  assert.equal(lifestyleItemScore(15, 5), 0);
  assert.equal(lifestyleItemScore(15, 10), 50); // 10분 목표 → 20분에서 0점
  const facilities = [
    { preference: "CONVENIENCE_STORE", name: "편의점", latitude: 35.1600, longitude: 129.1400 },
    { preference: "PARK", name: "공원", latitude: 35.1700, longitude: 129.1500 },
  ];
  const at = (lat, lng, extra) => ({ id: String(lat) + lng, lat, lng, rent: 50, maintenance: 8, deposit: 500, ...extra });
  const nearStore = at(35.1601, 129.1401);  // 편의점 바로 앞, 공원과는 멂
  const nearPark = at(35.1699, 129.1499);   // 공원 바로 앞, 편의점과는 멂
  const ranked = rankMaruListings([nearPark, nearStore], {
    preferences: [{ key: "CONVENIENCE_STORE", label: "편의점" }, { key: "PARK", label: "공원·산책" }, { key: "NIGHT_WALK", label: "밤길" }],
    facilities, walkTargets: { CONVENIENCE_STORE: 5, PARK: 10 },
  });
  assert.deepEqual(ranked.map(item => item.id), [nearStore.id, nearPark.id]); // 1순위 편의점이 가중치가 더 크다
  assert.deepEqual(ranked[0].lifestyleReasons.map(reason => reason.key), ["CONVENIENCE_STORE", "PARK"]); // 시설 핀이 없는 밤길은 제외
  assert.equal(ranked[0].maruRank, 1);
  const tie = rankMaruListings([at(35.1601, 129.1401, { id: "비쌈", rent: 60 }), at(35.1601, 129.1401, { id: "쌈", rent: 40 })],
    { preferences: [{ key: "CONVENIENCE_STORE", label: "편의점" }], facilities, walkTargets: {} });
  assert.deepEqual(tie.map(item => item.id), ["쌈", "비쌈"]);
  const none = rankMaruListings([at(1, 1, { id: "a", rent: 70 }), at(1, 1, { id: "b", rent: 30 })], {});
  assert.deepEqual(none.map(item => [item.id, item.rankedBy, item.lifestyleScore]), [["b", "cost", null], ["a", "cost", null]]);
});
