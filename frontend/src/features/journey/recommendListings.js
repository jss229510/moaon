// 마루 동네 찾기에서 저장한 동네의 매물 중, 마루에 답한 조건(임대·건물·방 구조·예산·보증금)에 맞는 매물을 고른다.
// 매물 데이터는 매물 검색 지도와 같은 소스(loadListings)를 쓴다.
import { cities, noPreference } from "../../data/maruRecommendation.js";

import { distanceMeters, generateListings } from "../../data/mapListingData.js";

export const RECOMMEND_COUNT = 2;

// 마루 매물 찾기용 샘플 매물. 마루에서 답한 임대 유형·건물·방 구조·예산·보증금·월 지출 상한을 모두 만족하도록 만든다.
// 같은 동네·같은 조건이면 항상 같은 매물이 나오고(시드 고정), 건물 유형에 맞는 층수·면적·관리비·옵션을 붙인다.
export const MARU_LISTING_COUNT = 12;

const buildingTypes = ["아파트", "빌라", "오피스텔", "단독·다가구"];
const roomTypes = ["원룸", "1.5룸", "투룸"];
const buildingProfiles = {
  아파트: { floors: [2, 18], maintenance: [9, 16], options: ["엘리베이터", "주차 가능", "보안 우수"],
    area: { 원룸: [24, 30], "1.5룸": [33, 42], 투룸: [46, 60] } },
  빌라: { floors: [1, 5], maintenance: [3, 8], options: ["주차 가능", "베란다"],
    area: { 원룸: [18, 25], "1.5룸": [26, 33], 투룸: [33, 46] } },
  오피스텔: { floors: [2, 20], maintenance: [8, 15], options: ["엘리베이터", "보안 우수", "풀옵션"],
    area: { 원룸: [19, 27], "1.5룸": [26, 34], 투룸: [36, 48] } },
  "단독·다가구": { floors: [1, 4], maintenance: [2, 6], options: ["베란다", "반려동물 가능"],
    area: { 원룸: [16, 23], "1.5룸": [24, 31], 투룸: [30, 42] } },
};
const commonOptions = ["남향", "풀옵션", "반려동물 가능", "베란다", "에어컨", "세탁기"];
const adjectives = ["햇살 좋은", "조용한", "깔끔한", "넓은", "채광 좋은", "가성비", "아늑한", "관리 잘된"];

function seededRandom(text) {
  let state = 0;
  for (const char of text) state = (state * 31 + char.charCodeAt(0)) >>> 0;
  state ||= 1;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}
const range = (random, [min, max]) => min + random() * (max - min);
const pick = (random, items) => items[Math.floor(random() * items.length)];
const chosen = value => value && value !== noPreference ? value : null;

export function getMaruListings(location, criteria) {
  const { lease, budgetManwon, depositManwon, monthlyCostLimitWon } = criteria;
  const jeonse = lease === "전세";
  if (!Number.isFinite(budgetManwon) || budgetManwon <= 0) return [];
  // 지원하지 않는 값(예: 다른 화면의 "원룸·투룸")은 고르지 않은 것으로 보고 여러 유형을 섞는다.
  const building = buildingProfiles[chosen(criteria.building)] ? criteria.building : null;
  const room = roomTypes.includes(chosen(criteria.room)) ? criteria.room : null;
  const costLimit = Number.isFinite(monthlyCostLimitWon) ? Math.floor(monthlyCostLimitWon / 10_000) : null;
  // 월세: 관리비를 1만 원도 못 넣을 만큼 월 지출 상한이 낮으면 조건을 만족하는 매물을 만들 수 없다.
  if (!jeonse && costLimit != null && costLimit < 2) return [];
  const random = seededRandom([criteria.city, criteria.neighborhood, lease, building, room, budgetManwon, depositManwon, costLimit].join("|"));
  const usedPrices = new Set();

  // 위치·준공연도는 매물 검색 지도와 같은 생성기에서 가져와 지도 핀 분포를 유지한다.
  return generateListings(location, MARU_LISTING_COUNT).map((base, index) => {
    const buildingType = building ?? buildingTypes[index % buildingTypes.length];
    const roomType = room ?? pick(random, roomTypes);
    const profile = buildingProfiles[buildingType];
    let maintenance = Math.round(range(random, profile.maintenance));
    let deposit;
    let rent;
    for (let attempt = 0; attempt < 8; attempt += 1) {
      if (jeonse) {
        rent = 0;
        deposit = Math.round(budgetManwon * (0.72 + random() * 0.28) / 100) * 100;
      } else {
        // 예산의 70~100% 사이 월세. 월 지출 상한이 있으면 월세+관리비가 상한 안에 들도록 맞춘다.
        const rentCap = costLimit == null ? budgetManwon : Math.min(budgetManwon, costLimit - 1);
        rent = Math.max(1, Math.round(rentCap * (0.7 + random() * 0.3)));
        const depositCap = Number.isFinite(depositManwon) ? depositManwon : 1000;
        deposit = Math.max(0, Math.round(depositCap * (0.3 + random() * 0.7) / 50) * 50);
      }
      if (!usedPrices.has(deposit + "/" + rent)) break;
    }
    usedPrices.add(deposit + "/" + rent);
    if (costLimit != null) maintenance = Math.max(1, Math.min(maintenance, costLimit - rent));
    const options = [...new Set([pick(random, profile.options), pick(random, commonOptions), ...(random() < 0.5 ? [pick(random, commonOptions)] : [])])];
    if (base.builtYear >= 2022) options.unshift("신축");
    const kind = buildingType === "오피스텔" ? "오피스텔 " + roomType : roomType + " · " + buildingType;
    return {
      ...base,
      id: "maru-" + (jeonse ? "jeonse-" : "monthly-") + base.id,
      title: criteria.neighborhood + " " + pick(random, adjectives) + " " + kind,
      lease: jeonse ? "전세" : "월세", buildingType, roomType, deposit, rent, maintenance,
      area: Math.round(range(random, profile.area[roomType])),
      floor: Math.round(range(random, profile.floors)),
      options,
    };
  });
}

// 마루 매물 찾기 샘플 매물 순위. 동네 추천과 같은 규칙으로 생활환경 점수를 매긴다.
// - 매물에서 마루 분석 때 찾은 시설 핀(선호별)까지의 직선거리로 도보 시간을 추정한다(nearbyFacilities.estimateTravel과 같은 식).
// - 선호마다 목표 도보 시간 안이면 100점, 넘으면 목표+max(목표, 10)분에서 0점이 되도록 줄인다.
// - 선호 순위 가중치는 n-r+1. 시설 핀이 없는 선호는 비교에서 뺀다.
// - 동점이면 월 지출(월세+관리비), 보증금이 낮은 순. 셋 다 같으면 공동 순위.
const walkMinutesTo = (from, facility) => Math.max(1, Math.round(
  distanceMeters(from, { lat: facility.latitude, lng: facility.longitude }) * 1.3 / 75));

export function lifestyleItemScore(minutes, target) {
  if (minutes <= target) return 100;
  const zeroAt = target + Math.max(target, 10);
  return Math.max(0, Math.round(100 * (zeroAt - minutes) / (zeroAt - target)));
}

export function rankMaruListings(listings, { preferences = [], facilities = [], walkTargets = {} } = {}) {
  const criteria = preferences.filter(({ key }) => facilities.some(facility => facility.preference === key));
  const weightSum = criteria.reduce((sum, _, index) => sum + criteria.length - index, 0);
  const scored = listings.map(listing => {
    const reasons = criteria.map(({ key, label }, index) => {
      const nearest = facilities.filter(facility => facility.preference === key)
        .map(facility => ({ facility, minutes: walkMinutesTo(listing, facility) }))
        .sort((a, b) => a.minutes - b.minutes)[0];
      const target = walkTargets[key] ?? 10;
      return { key, label, name: nearest.facility.name, minutes: nearest.minutes, target,
        score: lifestyleItemScore(nearest.minutes, target), weight: criteria.length - index };
    });
    const lifestyleScore = criteria.length
      ? Math.round(reasons.reduce((sum, reason) => sum + reason.score * reason.weight, 0) / weightSum) : null;
    return { ...listing, lifestyleScore, lifestyleReasons: reasons, monthlyCost: listing.rent + listing.maintenance };
  });
  const order = (a, b) => (b.lifestyleScore ?? 0) - (a.lifestyleScore ?? 0)
    || a.monthlyCost - b.monthlyCost || a.deposit - b.deposit;
  scored.sort((a, b) => order(a, b) || String(a.id).localeCompare(String(b.id)));
  let rank = 1;
  return scored.map((listing, index) => {
    if (index > 0 && order(listing, scored[index - 1]) !== 0) rank = index + 1;
    return { ...listing, maruRank: rank, rankedBy: criteria.length ? "lifestyle" : "cost" };
  });
}

/** 마루 답변 배열 → 매물 고르기에 쓰는 조건 */
export function criteriaFromAnswers(answers, step) {
  return {
    lease: answers[step.lease] ?? null,
    building: answers[step.building] ?? null,
    room: answers[step.room] ?? null,
    budget: answers[step.budget] ?? null,
    deposit: answers[step.deposit] ?? null,
  };
}

/** 저장한 동네의 좌표. 예전에 저장해 좌표가 없으면 마루 동네 데이터에서 찾는다. */
export function areaLocation(area) {
  if (!area) return null;
  const at = area.at ?? cities.find(city => city.name === area.city)?.areas.find(([name]) => name === area.name)?.slice(1, 3);
  if (!at) return null;
  const region = area.city + " " + area.name;
  return { lat: at[0], lng: at[1], address: region, placeName: area.name, query: region };
}

function typeMatches(listing, { building, room }) {
  // 지도 매물은 건물 유형이 없고 roomType에 "오피스텔"이 섞여 있다.
  if (building === "오피스텔") return listing.roomType === "오피스텔";
  if (!room || room === noPreference) return true;
  const rooms = room.split("·");
  return rooms.includes(listing.roomType) || (listing.roomType === "오피스텔" && rooms.includes("원룸"));
}

function withinBudget(listing, { lease, budget, deposit }) {
  if (lease !== "월세") return true;
  return (budget == null || listing.rent <= budget) && (deposit == null || listing.deposit <= deposit);
}

const monthly = listing => listing.rent + listing.maintenance;

/**
 * 조건에 맞는 매물부터 고르고, 모자라면 조건을 하나씩 풀어 채운다. 왜 골랐는지 note로 남긴다.
 * @returns [{ listing, note }]
 */
export function pickRecommendedListings(listings, criteria = {}, count = RECOMMEND_COUNT) {
  const hasCriteria = Object.values(criteria).some(value => value != null);
  const jeonse = criteria.lease === "전세";
  const tiers = [
    [listing => withinBudget(listing, criteria) && typeMatches(listing, criteria),
      jeonse ? "마루 추천 · 전세 매물 정보가 없어 월세 매물로 보여줘요" : hasCriteria ? "마루 추천 · 예산·방 구조 조건에 맞아요" : "마루 추천 · 저장한 동네 매물"],
    [listing => withinBudget(listing, criteria), listing => criteria.building === "오피스텔"
      ? `마루 추천 · 예산 이내지만 오피스텔이 아닌 ${listing.roomType}이에요`
      : `마루 추천 · 예산 이내지만 원하는 방 구조(${criteria.room})와 다른 ${listing.roomType}이에요`],
    [() => true, "마루 추천 · 조건에 맞는 매물이 부족해 예산을 넘는 매물도 보여줘요"],
  ];
  const picked = [];
  for (const [matches, note] of tiers) {
    const candidates = listings.filter(listing => matches(listing) && !picked.some(entry => entry.listing.id === listing.id))
      .sort((a, b) => monthly(a) - monthly(b));
    for (const listing of candidates) {
      if (picked.length >= count) return picked;
      picked.push({ listing, note: typeof note === "function" ? note(listing) : note });
    }
  }
  return picked;
}
