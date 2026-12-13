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
