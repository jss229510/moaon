// 최근 지역 저장 관련 공통 기능을 제공합니다.
import { listingPhoto } from "./listingPhoto.js";
import { apiRequest, getServerSession } from "./apiClient";

const STORAGE_KEY = "housingRecentRegions";
const FAVORITES_STORAGE_KEY = "housingFavoriteRegions";
const COMPARE_HISTORY_STORAGE_KEY = "housingRegionCompareHistory";
const MAX_RECENT_REGIONS = 6;
const MAX_COMPARE_HISTORY = 10;

// 최근 본 지역이 바뀌면 지역별 시세 카드가 다시 읽도록 알린다.
export const RECENT_REGIONS_EVENT = "housing:recent-regions-changed";
const notifyRecentRegions = () => window.dispatchEvent(new Event(RECENT_REGIONS_EVENT));

export function subscribeRecentRegions(listener) {
  const onStorage = (event) => {
    if (event.key === null || event.key === STORAGE_KEY || event.key === FAVORITES_STORAGE_KEY) listener();
  };
  window.addEventListener(RECENT_REGIONS_EVENT, listener);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(RECENT_REGIONS_EVENT, listener);
    window.removeEventListener("storage", onStorage);
  };
}

const normalizeName = (value) => typeof value === "string" ? value.trim().replace(/\s+/g, " ") : "";
const toNumberOrNull = (value) => Number.isFinite(value) ? value : null;

function persistState(stateKey, value) {
  apiRequest(`/api/my/state/${stateKey}`, {
    method: "PUT",
    body: JSON.stringify(value),
  }).catch(() => undefined);
}

function normalizeComparisonProperty(value) {
  if (typeof value === "string") return { label: normalizeName(value) };
  const title = normalizeName(value?.title);
  const location = normalizeName(value?.location);
  const label = [location, title].filter(Boolean).join(" · ");
  if (!label) return null;
  return {
    label,
    title: title || label,
    location,
    rent: toNumberOrNull(value?.rent),
    maintenance: toNumberOrNull(value?.maintenance),
    area: toNumberOrNull(value?.area),
    score: toNumberOrNull(value?.score),
    // 아래 값은 나중에 추가되어 예전 기록에는 없을 수 있습니다.
    deposit: toNumberOrNull(value?.deposit),
    lease: normalizeName(value?.lease),
    roomType: normalizeName(value?.roomType) || (value?.estimatedRoomType ? `${normalizeName(value.estimatedRoomType)} 추정` : ""),
    // 이미지 데이터 자체(data:)는 너무 커서 주소만 저장합니다.
    image: listingPhoto(value).startsWith("data:") ? "" : listingPhoto(value),
  };
}

export function loadRecentRegions() {
  try {
    const saved = JSON.parse(window.localStorage.getItem(STORAGE_KEY));
    if (!Array.isArray(saved)) return [];
    return saved
      .filter((region) => normalizeName(region?.name) && Number.isFinite(region?.viewedAt))
      .map((region) => ({
        name: normalizeName(region.name),
        source: region.source === "maru" ? "maru" : "search",
        viewedAt: region.viewedAt,
      }))
      .slice(0, MAX_RECENT_REGIONS);
  } catch {
    return [];
  }
}

// source를 주지 않으면 이미 기록된 지역의 분류(마루 추천·지역 검색)를 유지합니다.
export function recordRecentRegion(name, source) {
  const normalizedName = normalizeName(name);
  if (!normalizedName) return [];

  const saved = loadRecentRegions();
  const nextSource = source ?? saved.find((region) => region.name === normalizedName)?.source;
  const next = [
    { name: normalizedName, source: nextSource === "maru" ? "maru" : "search", viewedAt: Date.now() },
    ...saved.filter((region) => region.name !== normalizedName),
  ].slice(0, MAX_RECENT_REGIONS);

  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    persistState("recentRegions", next);
  } catch {
    // Storage permission errors should not stop the current search flow.
  }
  notifyRecentRegions();
  return next;
}

export function loadFavoriteRegionNames() {
  try {
    const saved = JSON.parse(window.localStorage.getItem(FAVORITES_STORAGE_KEY));
    if (!Array.isArray(saved)) return [];
    return [...new Set(saved.map(normalizeName).filter(Boolean))];
  } catch {
    return [];
  }
}

export function toggleFavoriteRegion(name) {
  const normalizedName = normalizeName(name);
  if (!normalizedName) return [];

  const favorites = loadFavoriteRegionNames();
  const next = favorites.includes(normalizedName)
    ? favorites.filter((item) => item !== normalizedName)
    : [normalizedName, ...favorites];

  try {
    window.localStorage.setItem(FAVORITES_STORAGE_KEY, JSON.stringify(next));
    persistState("favorites", next);
    notifyRecentRegions();
  } catch {
    // Storage permission errors should not stop the current interaction.
  }
  return next;
}

export function loadRegionCompareHistory() {
  try {
    const saved = JSON.parse(window.localStorage.getItem(COMPARE_HISTORY_STORAGE_KEY));
    if (!Array.isArray(saved)) return [];
    return saved
      .filter((item) => Array.isArray(item?.regions) && item.regions.length >= 2 && Number.isFinite(item?.comparedAt))
      .map((item) => {
        const properties = Array.isArray(item.properties)
          ? item.properties.map(normalizeComparisonProperty).filter(Boolean)
          : item.regions.map(normalizeComparisonProperty).filter(Boolean);
        return { id: String(item.id), regions: properties.map((property) => property.label), properties, comparedAt: item.comparedAt };
      })
      .filter((item) => item.properties.length >= 2)
      .slice(0, MAX_COMPARE_HISTORY);
  } catch {
    return [];
  }
}

export function recordRegionComparison(properties) {
  const normalizedProperties = properties.map(normalizeComparisonProperty).filter(Boolean)
    .filter((property, index, items) => items.findIndex((item) => item.label === property.label) === index);
  if (normalizedProperties.length < 2) return loadRegionCompareHistory();

  const regions = normalizedProperties.map((property) => property.label);
  const id = regions.slice().sort((left, right) => left.localeCompare(right, "ko")).join("|");
  const next = [
    { id, regions, properties: normalizedProperties, comparedAt: Date.now() },
    ...loadRegionCompareHistory().filter((item) => item.id !== id),
  ].slice(0, MAX_COMPARE_HISTORY);

  try {
    window.localStorage.setItem(COMPARE_HISTORY_STORAGE_KEY, JSON.stringify(next));
    persistState("comparisons", next);
  } catch {
    // Storage permission errors should not stop the current comparison.
  }
  return next;
}

export function removeRegionComparison(id) {
  const next = loadRegionCompareHistory().filter((item) => item.id !== id);
  try {
    window.localStorage.setItem(COMPARE_HISTORY_STORAGE_KEY, JSON.stringify(next));
    persistState("comparisons", next);
  } catch {
    // Storage permission errors should not stop the current interaction.
  }
  return next;
}
export async function hydrateRecentRegionState() {
  try {
    const owner = getServerSession()?.userId;
    const previousFavorites = window.localStorage.getItem(FAVORITES_STORAGE_KEY);
    const previousRecent = window.localStorage.getItem(STORAGE_KEY);
    const [recent, favorite, comparison] = await Promise.allSettled([
      apiRequest("/api/my/state/recentRegions"),
      apiRequest("/api/my/state/favorites"),
      apiRequest("/api/my/state/comparisons"),
    ]);
    if (!owner || owner !== getServerSession()?.userId) return;
    if (Array.isArray(recent.value)) {
      const changed = window.localStorage.getItem(STORAGE_KEY) !== previousRecent;
      const local = changed ? loadRecentRegions() : [];
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(recent.value));
      // 불러오는 동안 새로 본 지역이 있으면 서버 기록과 합쳐 둘 다 남깁니다.
      if (changed) {
        const merged = [...local, ...loadRecentRegions().filter((region) => !local.some((item) => item.name === region.name))]
          .sort((left, right) => right.viewedAt - left.viewedAt).slice(0, MAX_RECENT_REGIONS);
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(merged));
        persistState("recentRegions", merged);
      }
    }
    if (Array.isArray(favorite.value) && window.localStorage.getItem(FAVORITES_STORAGE_KEY) === previousFavorites) {
      window.localStorage.setItem(FAVORITES_STORAGE_KEY, JSON.stringify(favorite.value));
    }
    if (Array.isArray(comparison.value)) window.localStorage.setItem(COMPARE_HISTORY_STORAGE_KEY, JSON.stringify(comparison.value));
    notifyRecentRegions();
  } catch {
    // 로그인 전이나 네트워크 오류에는 기존 캐시를 그대로 사용한다.
  }
}
