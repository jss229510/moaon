// 마루 동네 찾기: 저장된 이사 조건으로 생활권(역·동 주변 5km)을 고르고, 생활권 안에서 조건에 가장 맞는 매물을 고른다.
// 화면·네트워크와 무관한 계산만 둔다(테스트: livingAreas.test.js).

export const AREA_RADIUS_KM = 5;
export const AREA_COUNT = 3;
export const SHORTLIST_COUNT = 8;
export const HIGHLIGHT_COUNT = 5;
export const LISTINGS_PER_AREA = 20;
export const MAX_PICKED = 3;

const DEFAULT_WEIGHTS = { transport: 3, housingCost: 3, amenities: 3 };
const TARGET_WEIGHT = 2.5;

const clamp = (value, min = 0, max = 1) => Math.max(min, Math.min(max, value));

export const money = (value) => {
  if (value >= 10000) {
    const eok = Math.floor(value / 10000);
    const rest = value % 10000;
    return `${eok}억${rest ? " " + rest.toLocaleString("ko-KR") + "만" : ""} 원`;
  }
  return `${value.toLocaleString("ko-KR")}만 원`;
};

/** 두 좌표([lat, lng]) 사이 직선거리(km) */
export function distanceKm(a, b) {
  const rad = (degree) => (degree * Math.PI) / 180;
  const h = Math.sin(rad(b[0] - a[0]) / 2) ** 2
    + Math.cos(rad(a[0])) * Math.cos(rad(b[0])) * Math.sin(rad(b[1] - a[1]) / 2) ** 2;
  return 12742 * Math.asin(Math.min(1, Math.sqrt(h)));
}

function ringContains([lat, lng], ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if ((yi > lat) !== (yj > lat) && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** GeoJSON Polygon·MultiPolygon(좌표는 [lng, lat]) 안에 점([lat, lng])이 있는지 */
export function pointInGeometry(at, geometry) {
  const polygons = geometry?.type === "Polygon" ? [geometry.coordinates]
    : geometry?.type === "MultiPolygon" ? geometry.coordinates : [];
  return polygons.some(([outer, ...holes]) => ringContains(at, outer) && !holes.some((hole) => ringContains(at, hole)));
}

/** 대중교통 편도 시간 추정: 직선거리 기준(도보·대기 8분 + 평균 시속 25km). 실제 노선 시간이 아니다. */
export const estimateCommuteMinutes = (km) => Math.round(8 + km * 2.4);

/** 이사 조건(conditionsStore 형식) → 매물·생활권 평가 기준 */
export function conditionsCriteria(conditions) {
  const lease = conditions?.dealType ?? "월세";
  return {
    lease,
    rooms: conditions?.roomTypes ?? [],
    rentBudget: lease === "전세" ? null : conditions?.rentBudget ?? null,
    depositBudget: conditions?.depositBudget ?? null,
    maxCommute: conditions?.maxCommute ?? null,
  };
}

const roomMatches = (listing, rooms) => !rooms.length || rooms.includes(listing.roomType)
  || (listing.roomType === "오피스텔" && rooms.includes("원룸"));

/**
 * 매물 한 곳을 조건과 비교한다.
 * @param ignore 사용자가 잠시 끈 조건("rent" | "deposit" | "room")
 * @returns {{ listing, matched, failures: string[], warnings: string[], reasons: string[], score: number, monthly: number }}
 */
export function evaluateListing(listing, criteria, { ignore = [] } = {}) {
  const failures = [];
  const reasons = [];
  let score = 0;

  if (criteria.rentBudget != null && !ignore.includes("rent")) {
    const room = criteria.rentBudget - listing.rent;
    if (room >= 0) {
      score += 35 + Math.min(10, (room / criteria.rentBudget) * 40);
      reasons.push(room > 0 ? `월세가 한도보다 ${room}만 원 낮아요` : "월세가 한도 안이에요");
    } else failures.push(`월세 한도 ${-room}만 원 초과`);
  } else score += 25;

  if (criteria.depositBudget != null && !ignore.includes("deposit")) {
    if (listing.deposit <= criteria.depositBudget) {
      score += 15;
      if (criteria.lease === "전세") reasons.push("보증금이 한도 안이에요");
    } else failures.push(`보증금 한도 ${money(listing.deposit - criteria.depositBudget)} 초과`);
  } else score += 10;

  if (criteria.rooms.length && !ignore.includes("room")) {
    if (roomMatches(listing, criteria.rooms)) {
      score += 20;
      reasons.push(`원하는 방 구조(${listing.roomType})예요`);
    } else failures.push(`원하는 방 구조와 다른 ${listing.roomType}`);
  } else score += 12;

  const walk = listing.walkMinutes ?? 15;
  score += Math.max(0, 12 - walk * 0.8);
  if (walk <= 7) reasons.push(`생활권 중심까지 도보 ${walk}분`);
  score += clamp(((listing.score ?? 80) - 68) / 29) * 8;
  if (listing.builtYear >= 2020) reasons.push(`${listing.builtYear}년 준공 신축급`);

  const warnings = listing.maintenance == null ? ["관리비 정보가 없어요"] : [];
  return {
    listing, failures, warnings, reasons, matched: failures.length === 0,
    score: Math.round(score), monthly: listing.rent + (listing.maintenance ?? 0),
  };
}

/** 조건을 모두 맞춘 매물 → 확인할 것 적은 매물 → 점수 높은 매물 → 월 지출 낮은 매물 순 */
export function rankListings(listings, criteria, options) {
  return listings.map((listing) => evaluateListing(listing, criteria, options))
    .sort((a, b) => Number(b.matched) - Number(a.matched) || a.warnings.length - b.warnings.length
      || b.score - a.score || a.monthly - b.monthly || String(a.listing.id).localeCompare(String(b.listing.id)));
}

function quickScore(candidate, { workCenter, targetKeys, criteria }) {
  const commute = workCenter ? estimateCommuteMinutes(distanceKm(candidate.at, workCenter)) : 30;
  const limit = criteria.maxCommute ?? 60;
  const kind = candidate.kind === "station" ? 12 : candidate.kind === "center" ? 0 : 4;
  return (targetKeys.includes(candidate.regionKey) ? 30 : 0) + kind - Math.max(0, commute - limit) * 2 - commute * 0.3;
}

/** 거리가 gap(km)보다 가까운 후보는 건너뛰며 count개를 고른다. 못 채우면 간격을 줄인다. */
function spread(sorted, count, gaps) {
  let picked = [];
  for (const gap of gaps) {
    picked = [];
    for (const item of sorted) {
      if (picked.length >= count) break;
      if (picked.every((other) => distanceKm(other.at, item.at) >= gap)) picked.push(item);
    }
    if (picked.length >= Math.min(count, sorted.length)) break;
  }
  return picked;
}

/** 매물을 불러오기 전에, 통근·희망 지역만으로 살펴볼 후보를 추린다. */
export function shortlistCandidates(candidates, context, count = SHORTLIST_COUNT) {
  const sorted = [...candidates].sort((a, b) => quickScore(b, context) - quickScore(a, context) || a.id.localeCompare(b.id));
  return spread(sorted, count, [2, 1, 0]);
}

/**
 * 생활권 하나를 점수화하고, 카드에 보여 줄 근거(chips)와 한 줄 이유를 만든다.
 * @param context { criteria, weights, workCenter: [lat, lng] | null, targetKeys: string[], listings }
 */
export function scoreLivingArea(candidate, { criteria, weights, workCenter, targetKeys, listings }) {
  const km = workCenter ? distanceKm(candidate.at, workCenter) : null;
  const commute = km == null ? null : estimateCommuteMinutes(km);
  const limit = criteria.maxCommute;
  const withinCommute = commute == null || limit == null || commute <= limit;
  const inTarget = targetKeys.includes(candidate.regionKey);
  const evaluated = listings.map((listing) => evaluateListing(listing, criteria));
  const matched = evaluated.filter((entry) => entry.matched);
  const avgRent = matched.length ? Math.round(matched.reduce((sum, entry) => sum + entry.listing.rent, 0) / matched.length) : null;
  const saving = criteria.rentBudget != null && avgRent != null ? criteria.rentBudget - avgRent : null;

  const commuteFit = commute == null ? 0.5
    : limit ? clamp(1 - (commute / limit) * 0.5 - (commute > limit ? (commute - limit) / limit : 0))
    : clamp(1 - commute / 90);
  const budgetFit = clamp((listings.length ? matched.length / listings.length : 0)
    + (saving > 0 && criteria.rentBudget ? Math.min(0.2, saving / criteria.rentBudget) : 0));
  // 역 주변 > 동·읍 중심·경계 안 격자 점 > 지역 중심
  const amenityFit = candidate.kind === "station" ? (candidate.subway ? 1 : 0.85) : candidate.kind === "center" ? 0.4 : 0.55;
  const w = { ...DEFAULT_WEIGHTS, ...weights };
  const targetWeight = targetKeys.length ? TARGET_WEIGHT : 0;
  const total = w.transport * commuteFit + w.housingCost * budgetFit + w.amenities * amenityFit + (inTarget ? targetWeight : 0);
  const score = Math.max(0, Math.round((total / (w.transport + w.housingCost + w.amenities + targetWeight)) * 100) - (withinCommute ? 0 : 25));

  const chips = [
    commute != null ? { icon: "commute", text: `통근 약 ${commute}분` } : null,
    { icon: "home", text: `조건 일치 매물 ${matched.length}건` },
    inTarget ? { icon: "pin", text: "희망 지역 일치", strong: true }
      : saving > 0 ? { icon: "money", text: `월세 평균 ${saving}만 원 여유` }
      : candidate.kind === "station" ? { icon: "train", text: "역세권 생활권" } : null,
  ].filter(Boolean);

  const reason = !withinCommute ? `통근이 허용 시간보다 약 ${commute - limit}분 길어요`
    : !matched.length ? "통근은 맞지만 예산·방 구조에 맞는 매물이 적어요"
    : inTarget ? "희망 지역 안에서 통근과 예산 조건을 모두 충족해요"
    : saving > 0 ? `통근 조건을 충족하고 월세가 평균 ${saving}만 원 여유 있어요`
    : "통근과 예산 조건을 모두 충족해요";

  return { ...candidate, km, commute, withinCommute, inTarget, matchedCount: matched.length, listingCount: listings.length, avgRent, saving, score, chips, reason };
}

/** 통근 조건을 맞춘 생활권 → 점수 순으로, 서로 3km 이상 떨어진 생활권 count곳을 고른다. */
export function rankLivingAreas(scored, count = AREA_COUNT) {
  const sorted = [...scored].sort((a, b) => Number(b.withinCommute) - Number(a.withinCommute)
    || b.score - a.score || (a.commute ?? 0) - (b.commute ?? 0) || a.id.localeCompare(b.id));
  return spread(sorted, count, [3, 1.5, 0]).map((area, index) => ({ ...area, rank: index + 1 }));
}
