import assert from "node:assert/strict";
import test from "node:test";
import { BADGE, compareHomes, formatArea, formatBreakdown, formatStation, homeMetrics, withParticle } from "./compareHomes.js";

// A: 월 69만 원(55+14), 센텀시티역 도보 4분 / B: 월 64만 원(58+6), 중동역 도보 11분
const a = { id: "a", title: "역세권 오피스텔 A", deposit: 1000, rent: 55, maintenance: 14, brokerFee: 26, movingCost: 102, stationName: "센텀시티역", stationMinutes: 4, area: 23.1 };
const b = { id: "b", title: "주택가 오피스텔 B", deposit: 700, rent: 58, maintenance: 6, brokerFee: 26, movingCost: 99, stationName: "중동역", stationMinutes: 11, area: 26.4 };
const badgeOf = (result, id) => result.perHome.find(entry => entry.home.id === id).badge;

test("4개 지표를 계산하고 표시 형식을 맞춘다", () => {
  const metrics = homeMetrics(a);
  assert.equal(metrics.initial.total, 1128);
  assert.equal(formatBreakdown(metrics.initial), "보증금 1,000만 원 + 중개수수료 26만 원 + 이사비 102만 원");
  assert.equal(metrics.monthly.total, 69);
  assert.equal(formatBreakdown(metrics.monthly), "월세 55만 원 + 관리비 14만 원");
  assert.equal(formatStation(metrics.station), "센텀시티역 도보 4분");
  assert.equal(formatArea(metrics.area), "23.1㎡ (약 7평)");
  assert.equal(formatArea(homeMetrics(b).area), "26.4㎡ (약 8평)");
});

test("A가 역에 더 가깝고 B가 더 싸면 각각 배지를 붙인다", () => {
  const result = compareHomes([a, b]);
  assert.equal(badgeOf(result, "a"), BADGE.commute);
  assert.equal(badgeOf(result, "b"), BADGE.cost);
  const [first, second] = result.perHome;
  assert.match(second.advantages[0], /주택가 오피스텔 B는 월 고정 주거비가 역세권 오피스텔 A보다 월 5만 원 적어요/);
  assert.match(first.advantages[0], /역세권 오피스텔 A는 센텀시티역 도보 4분으로 주택가 오피스텔 B보다 7분 더 가까워요/);
  assert.ok(first.advantages.length >= 1 && first.advantages.length <= 2);
  assert.match(result.summary, /고정비를 아끼고 싶다면 주택가 오피스텔 B, 출퇴근 편의가 중요하다면 역세권 오피스텔 A를 추천해요/);
});

test("한 매물이 비용·통근 모두 우세하면 배지 하나로 합친다", () => {
  const result = compareHomes([{ ...a, rent: 40 }, b]);
  assert.equal(badgeOf(result, "a"), BADGE.both);
  assert.equal(badgeOf(result, "b"), null);
  assert.match(result.summary, /비용과 역까지 거리 모두 유리해요/);
});

test("월 고정 주거비가 같으면 초기 필요 자금으로 비용 우선을 정한다", () => {
  const result = compareHomes([{ ...a, rent: 50 }, b]); // 둘 다 월 64만 원, B의 초기 자금이 더 적음
  assert.equal(badgeOf(result, "b"), BADGE.cost);
  assert.ok(result.notes.some(note => note.includes("초기 필요 자금으로 비교했어요")));
});

test("값이 완전히 같으면 배지 없이 비슷하다고 안내한다", () => {
  const twin = { ...a, id: "c", title: "쌍둥이 오피스텔 C" };
  const result = compareHomes([a, twin]);
  assert.ok(result.perHome.every(entry => entry.badge === null));
  assert.ok(result.notes.includes("두 매물의 비용이 비슷해요. 월 고정 주거비와 초기 필요 자금이 같아요."));
  assert.ok(result.notes.includes("두 매물의 역까지 거리가 비슷해요."));
});

test("매물이 1개뿐이면 배지 없이 추가를 안내한다", () => {
  const result = compareHomes([a]);
  assert.equal(result.count, 1);
  assert.equal(result.perHome[0].badge, null);
  assert.equal(result.summary, "비교할 매물을 하나 더 추가해 보세요.");
});

test("일부 금액이 비어 있으면 0으로 보지 않고 비용 비교에서 뺀다", () => {
  const partial = { ...b, maintenance: null, movingCost: undefined };
  const metrics = homeMetrics(partial);
  assert.equal(metrics.monthly.incomplete, true);
  assert.equal(metrics.initial.incomplete, true);
  assert.equal(formatBreakdown(metrics.monthly), "월세 58만 원 + 관리비 정보 없음");
  assert.equal(formatBreakdown(metrics.initial), "보증금 700만 원 + 중개수수료 26만 원 + 이사비 정보 없음");
  const result = compareHomes([a, partial]);
  assert.equal(badgeOf(result, "b"), null);       // 관리비가 없으니 B를 더 싸다고 보지 않는다
  assert.equal(badgeOf(result, "a"), BADGE.commute); // 통근은 값이 있으니 그대로 비교
  assert.ok(result.notes.some(note => note.includes("주택가 오피스텔 B는 월 고정 주거비 일부 정보가 없어")));
  assert.equal(formatStation(homeMetrics({ ...a, stationName: "", stationMinutes: null }).station), "정보 없음");
});

test("매물이 3개 이상이어도 같은 규칙으로 동작한다", () => {
  const c = { ...b, id: "c", title: "신축 원룸 C", rent: 50, maintenance: 5, stationMinutes: 8 };
  const d = { ...a, id: "d", title: "역 앞 원룸 D", rent: 60, stationMinutes: 2 };
  const result = compareHomes([a, b, c, d]);
  assert.equal(badgeOf(result, "c"), BADGE.cost);
  assert.equal(badgeOf(result, "d"), BADGE.commute);
  assert.equal(badgeOf(result, "a"), null);
  assert.match(result.perHome[2].advantages[0], /다음으로 좋은 주택가 오피스텔 B보다 월 9만 원 적어요/);
  const tie3 = compareHomes([a, { ...a, id: "x", title: "X" }, { ...a, id: "y", title: "Y" }]);
  assert.ok(tie3.notes.includes("세 매물의 비용이 비슷해요. 월 고정 주거비와 초기 필요 자금이 같아요."));
});

test("예전 형식(중개·이사비 한 칸)으로 저장한 매물도 합계를 낸다", () => {
  const legacy = homeMetrics({ deposit: 1000, oneTime: 128 });
  assert.equal(legacy.initial.total, 1128);
  assert.equal(legacy.initial.incomplete, false);
});

test("받침에 맞춰 조사를 고른다", () => {
  assert.equal(withParticle("오피스텔 B", ["을", "를"]), "오피스텔 B를");
  assert.equal(withParticle("원룸", ["을", "를"]), "원룸을");
  assert.equal(withParticle("101호 M", ["은", "는"]), "101호 M은");
});
