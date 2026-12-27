// 매물 변환 집 동작을 검증합니다.
import assert from "node:assert/strict";
import test from "node:test";
import { homeMetrics, formatStation } from "./compareHomes.js";
import { listingToHome, stationNameOf, requiresActualListing } from "./listingToHome.js";

test("예시와 과거 거래는 실제 계약 매물 확정 전에 확인이 필요하다", () => {
  assert.equal(requiresActualListing({ sourceKind: "SAMPLE" }), true);
  assert.equal(requiresActualListing({ sourceKind: "RENTAL_TRANSACTION" }), true);
  assert.equal(requiresActualListing({ title: "직접 등록" }), false);
});

const listing = { id: "listing-x-0", title: "덕진동 조용한 원룸", location: "전주 덕진구 덕진동", deposit: 500, rent: 38, maintenance: 6, area: 21 };

test("지도 매물을 집 비교 매물로 바꾸고, 가까운 지하철역을 통근 거리로 쓴다", () => {
  const home = listingToHome(listing, [{ key: "subway", place: { name: "역삼역 2호선", walk: 7 } }, { key: "mart", place: { name: "마트", walk: 3 } }]);
  assert.equal(home.id, "listing-x-0");
  assert.equal(home.stationName, "역삼역");
  assert.equal(formatStation(homeMetrics(home).station), "역삼역 도보 7분");
  assert.equal(homeMetrics(home).monthly.total, 44);
});

test("지도 매물에 없는 값은 0이 아니라 정보 없음으로 남긴다", () => {
  const metrics = homeMetrics(listingToHome(listing));
  assert.equal(metrics.initial.incomplete, true);
  assert.equal(metrics.initial.total, 500);
  assert.equal(formatStation(metrics.station), "정보 없음");
});

test("역 이름에서 노선명을 뗀다", () => {
  assert.equal(stationNameOf("서면역 1호선"), "서면역");
  assert.equal(stationNameOf("센텀시티역"), "센텀시티역");
  assert.equal(stationNameOf(null), null);
});
