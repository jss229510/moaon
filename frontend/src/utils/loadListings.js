// 불러오기 매물 관련 공통 기능을 제공합니다.
import { generateListings } from "../data/mapListingData";
import { apiRequest } from "./apiClient";
import { snapListingsToBuildings } from "./snapListingsToBuildings";
import { getMaruListings, rankMaruListings } from "../features/journey/recommendListings";
import { distinctTitles } from "../features/journey/distinctTitles";

/**
 * 매물만 불러온다(건물 위치 보정 없음). 백엔드에 연결할 수 없으면 같은 규칙의 목업 매물을 만든다.
 * 같은 location·count면 항상 같은 매물(id 포함)이 나온다.
 */
export function fetchListings(location, count = 8) {
  const parameters = new URLSearchParams({
    query: location.query,
    lat: String(location.lat),
    lng: String(location.lng),
    address: location.address || "",
    placeName: location.placeName || "",
    count: String(count),
  });
  return apiRequest(`/api/listings?${parameters}`)
    .then((value) => (Array.isArray(value) ? value : []))
    .catch(() => generateListings(location, count));
}

// 매물을 불러온 뒤 핀을 주변 실제 주거용 건물 위치로 옮깁니다.
// 백엔드에 연결할 수 없으면 목업 매물을, 건물 검색에 실패하면 원래 좌표를 그대로 씁니다.
// 매물 검색 지도와 이사 여정(마루 추천 매물)이 같은 매물을 보도록 한곳에서 불러옵니다.
export function loadListings(location, count = 8) {
  return fetchListings(location, count)
    .then((items) => snapListingsToBuildings(items, location).catch(() => items));
}

const buildingLabels = { APARTMENT: "아파트", ROW_OR_MULTI_UNIT: "빌라", OFFICETEL: "오피스텔", DETACHED_OR_MULTI_HOUSEHOLD: "단독·다가구" };
const roomLabels = { ONE_ROOM: "원룸", ONE_AND_HALF_ROOM: "1.5룸", TWO_ROOM: "투룸" };
const toWon = value => Number.isFinite(value) && value >= 0 ? Math.round(value * 10000) : null;
const toManwon = value => Number.isFinite(value) ? value / 10000 : null;

export async function loadRentalExamples(search, signal) {
  if (!search?.areaQuery && !/^[0-9]{10}$/.test(search?.regionCode ?? "")) return { status: "unavailable", listings: [] };
  const monthly = search.lease === "월세";
  if (!monthly && search.lease !== "전세") return { status: "unavailable", listings: [] };
  const buildingType = Object.keys(buildingLabels).find(key => buildingLabels[key] === search.building);
  const roomType = Object.keys(roomLabels).find(key => roomLabels[key] === search.room);
  const final = search.rentalExampleConditions;
  const preferences = final?.preferences ?? (search.preferences ?? []).map(item => item.key);
  const nonWalking = new Set(["RUNNING_ROUTE", "QUIET_AT_NIGHT", "AWAY_FROM_MAJOR_ROADS", "GREEN_SURROUNDINGS", "NIGHT_WALK", "AIR_QUALITY"]);
  const maxWalkMinutes = Object.fromEntries(Object.entries(final?.maxWalkMinutes ?? search.walkTargets ?? {})
    .filter(([key, minutes]) => preferences.includes(key) && !nonWalking.has(key) && Number.isInteger(minutes) && minutes > 0 && minutes <= 999));
  const request = {
    regionCode: search.regionCode,
    housing: final?.housing ?? {
      leaseType: monthly ? "MONTHLY" : "JEONSE", buildingType, roomType,
      maxDepositWon: toWon(monthly ? search.depositManwon : search.budgetManwon),
      maxMonthlyRentWon: monthly ? toWon(search.budgetManwon) : null,
      maxMonthlyCostWon: search.monthlyCostLimitWon ?? null,
    },
    preferences,
    preferenceOrder: final?.preferenceOrder ?? preferences,
    maxWalkMinutes,
    preferenceContexts: final?.preferenceContexts ?? {},
    busRouteNumber: final?.busRouteNumber ?? null,
  };
  const response = await apiRequest("/api/my/rental-examples/search" + (search.areaQuery ? "?" + new URLSearchParams({ area: search.areaQuery }) : ""), {
    method: "POST", body: JSON.stringify(request), signal,
  });
  return rentalResults(response, request, search);
}

export function rentalResults(response, request, search = {}) {
  if (!Array.isArray(response?.listings)) throw new Error("실거래 사례 응답을 확인하지 못했어요.");
  const labels = new Map((search.preferences ?? []).map(item => [item.key, item.label]));
  const rentalAnalysisKey = JSON.stringify([request, response.listings.map(item => [item.id, item.lifestyleScore, item.lifestyleRank])]);
  const listings = response.listings.filter(item => item?.sourceKind === "RENTAL_TRANSACTION").map(item => ({
    id: item.id, title: item.title, location: item.region,
    sourceKind: item.sourceKind, rentalAnalysisKey, lease: item.leaseType === "JEONSE" ? "전세" : "월세",
    buildingType: buildingLabels[item.buildingType] ?? "미확인",
    roomType: roomLabels[item.roomType] ?? null, estimatedRoomType: roomLabels[item.estimatedRoomType] ?? null,
    deposit: toManwon(item.depositWon), rent: toManwon(item.monthlyRentWon), maintenance: toManwon(item.maintenanceWon),
    area: item.areaSquareMeters ?? null, floor: item.floor ?? null, builtYear: item.buildYear ?? null,
    contractDate: item.contractDate ?? null, contractType: item.contractType ?? null,
    matchingTransactionCount: item.matchingTransactionCount ?? 1,
    buildingAddress: item.roadAddress ?? item.lotAddress ?? null,
    lat: item.latitude ?? null, lng: item.longitude ?? null, options: [], walkMinutes: null,
    housingStatus: item.housingStatus, conditionChecks: item.conditionChecks ?? [],
    maruRank: item.lifestyleRank ?? null, lifestyleScore: item.lifestyleScore ?? null, score: item.lifestyleScore ?? null,
    rankedBy: item.lifestyleRank != null ? "lifestyle" : "recency",
    lifestyleReasons: (item.lifestyleEvidence ?? []).map(evidence => ({
      key: evidence.preference, label: labels.get(evidence.preference) ?? evidence.preference,
      name: evidence.name, minutes: evidence.walkingMinutes, target: evidence.targetMinutes,
      score: evidence.score, includedInScore: evidence.includedInScore,
    })),
  }));
  return { status: listings.length ? "real" : response.partial ? "partial-empty" : "empty", listings,
    partial: response.partial, excludedCriteria: response.excludedCriteria ?? [] };
}

// The map results and the journey's automatic recommendations use exactly the same source and rank order.
export async function loadMaruListingResults(location, search, signal) {
  let result;
  try {
    result = await loadRentalExamples(search, signal);
  } catch (error) {
    if (signal?.aborted) throw error;
    result = { status: "error", listings: [] };
  }
  if (result.listings.length) return { ...result, listings: distinctTitles(result.listings) };
  const examples = rankMaruListings(getMaruListings(location, search), search)
    .map(item => ({ ...item, sourceKind: "SAMPLE" }));
  return { ...result, listings: distinctTitles(examples) };
}
