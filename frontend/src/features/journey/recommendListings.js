// 마루 동네 찾기에서 저장한 동네의 매물 중, 마루에 답한 조건(임대·건물·방 구조·예산·보증금)에 맞는 매물을 고른다.
// 매물 데이터는 매물 검색 지도와 같은 소스(loadListings)를 쓴다.
import { cities, noPreference } from "../../data/maruRecommendation.js";

import { generateListings } from "../../data/mapListingData.js";

export const RECOMMEND_COUNT = 2;

const sampleBuildingTypes = ["빌라", "아파트", "단독·다가구", "오피스텔"];

export function getMaruListings(location, criteria) {
  const { lease, building, room, budgetManwon, depositManwon, monthlyCostLimitWon } = criteria;
  const jeonse = lease === "전세";
  if (!Number.isFinite(budgetManwon) || budgetManwon <= 0) return [];
  return generateListings(location, 160)
    .map((item, index) => {
      const officetelTemplate = item.roomType === "오피스텔";
      const buildingType = officetelTemplate ? "오피스텔" : sampleBuildingTypes[index % sampleBuildingTypes.length];
      const roomType = officetelTemplate ? "원룸" : item.roomType;
      const reference = cities.find(city => city.name === criteria.city)?.areas
        .find(([name]) => name === criteria.neighborhood)?.[6] ?? item.deposit * 10;
      const priceFactor = 0.72 + (index % 13) * 0.022;
      const deposit = jeonse
        ? Math.round(Math.min(reference, budgetManwon) * priceFactor)
        : Number.isFinite(depositManwon)
          ? Math.round(Math.min(item.deposit, depositManwon * priceFactor))
          : item.deposit;
      const rent = jeonse ? 0 : Math.max(1, Math.min(item.rent, Math.floor(budgetManwon * priceFactor)));
      return {
        ...item, id: "maru-" + (jeonse ? "jeonse-" : "monthly-") + item.id, lease, buildingType, roomType, deposit, rent,
        title: officetelTemplate ? item.title : item.title + " · " + buildingType,
      };
    })
    .filter(item => (!building || building === noPreference || item.buildingType === building)
      && (!room || room === noPreference || item.roomType === room)
      && (jeonse ? item.deposit <= budgetManwon
        : item.rent <= budgetManwon && (!Number.isFinite(depositManwon) || item.deposit <= depositManwon)))
    .filter(item => monthlyCostLimitWon == null || (
      Number.isFinite(item.rent) && Number.isFinite(item.maintenance)
      && (item.rent + item.maintenance) * 10_000 <= monthlyCostLimitWon
    ))
    .slice(0, 10);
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
