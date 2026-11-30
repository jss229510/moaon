// 마루 동네 찾기에 쓰는 지역 경계·생활권 후보를 불러온다.
// - 시군구 경계: OpenStreetMap Nominatim (실패하면 카카오 주소 검색으로 중심 좌표만)
// - 생활권 후보(역·동): OpenStreetMap Overpass (실패하면 카카오 지하철역 검색)
// 같은 지역은 브라우저에 저장해 두고 다시 요청하지 않는다. 지역 이름 외의 사용자 정보는 보내지 않는다.
import { formatRegionShort, regionKey } from "./conditionsStore";
import { findRegionLabel } from "./kakaoRegion";
import { loadKakaoMaps } from "./loadKakaoMaps";
import { AREA_COUNT, distanceKm, pointInGeometry } from "../features/maru/livingAreas.js";

const NOMINATIM_URL = "https://nominatim.openstreetmap.org/search";
const NOMINATIM_REVERSE_URL = "https://nominatim.openstreetmap.org/reverse";
const OVERPASS_URLS = ["https://overpass-api.de/api/interpreter", "https://overpass.kumi.systems/api/interpreter"];
const CACHE_PREFIX = "maruGeo:v1:";
const memoryCache = new Map();

function readCache(key) {
  if (memoryCache.has(key)) return memoryCache.get(key);
  try {
    const raw = window.localStorage.getItem(CACHE_PREFIX + key);
    if (!raw) return undefined;
    const value = JSON.parse(raw);
    memoryCache.set(key, value);
    return value;
  } catch {
    return undefined;
  }
}

function writeCache(key, value) {
  memoryCache.set(key, value);
  try {
    window.localStorage.setItem(CACHE_PREFIX + key, JSON.stringify(value));
  } catch {
    // 저장 공간이 부족하면 이번 화면에서만 기억한다.
  }
}

// Nominatim 이용 정책(초당 1회)을 지키도록 요청을 한 줄로 세운다.
let nominatimQueue = Promise.resolve();
function queueNominatim(task) {
  const run = nominatimQueue.then(task);
  nominatimQueue = run.catch(() => undefined).then(() => new Promise((resolve) => window.setTimeout(resolve, 1100)));
  return run;
}

async function fetchJson(url, options = {}, timeoutMs = 20000) {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { ...options, signal: controller.signal });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return await response.json();
  } finally {
    window.clearTimeout(timer);
  }
}

const SIDO_ALIASES = {
  전남광주통합특별시: ["광주광역시", "전라남도"],
  강원특별자치도: ["강원도"],
  전북특별자치도: ["전라북도"],
};

function nominatimPick(results, region) {
  const name = region.sigungu || region.sido;
  const sidoNames = [region.sido, ...(SIDO_ALIASES[region.sido] ?? [])];
  const polygons = results.filter((item) => item.geojson && /Polygon/.test(item.geojson.type));
  const named = polygons.filter((item) => item.name === name || item.name?.replace(/\s/g, "") === name.replace(/\s/g, ""));
  return named.find((item) => sidoNames.some((sido) => item.display_name?.includes(sido)))
    ?? named[0]
    ?? polygons.find((item) => item.category === "boundary" || item.class === "boundary")
    ?? null;
}

async function kakaoCenter(region) {
  const kakao = await loadKakaoMaps();
  return new Promise((resolve) => {
    new kakao.maps.services.Geocoder().addressSearch([region.sido, region.sigungu].filter(Boolean).join(" "), (results, status) => {
      const first = status === kakao.maps.services.Status.OK ? results[0] : null;
      resolve(first ? [Number(first.y), Number(first.x)] : null);
    });
  });
}

/**
 * 시군구 경계와 중심 좌표.
 * @returns {Promise<{ key, region, label, center: [lat, lng] | null, geometry: object | null, relationId: number | null }>}
 */
export async function fetchRegionGeo(region) {
  const key = "region:" + regionKey(region);
  const cached = readCache(key);
  if (cached) return cached;
  const label = formatRegionShort(region);
  let result = { key: regionKey(region), region, label, center: null, geometry: null, relationId: null };

  try {
    const parameters = new URLSearchParams({
      q: [region.sigungu, region.sido].filter(Boolean).join(" "),
      format: "jsonv2",
      polygon_geojson: "1",
      polygon_threshold: "0.002",
      countrycodes: "kr",
      "accept-language": "ko",
      limit: "5",
    });
    const results = await queueNominatim(() => fetchJson(`${NOMINATIM_URL}?${parameters}`, { headers: { Accept: "application/json" } }));
    const picked = Array.isArray(results) ? nominatimPick(results, region) : null;
    if (picked) {
      result = {
        ...result,
        center: [Number(picked.lat), Number(picked.lon)],
        geometry: picked.geojson,
        relationId: picked.osm_type === "relation" ? Number(picked.osm_id) : null,
      };
    }
  } catch {
    // 경계를 못 받으면 아래에서 중심 좌표만 찾는다.
  }

  if (!result.center) {
    const center = await kakaoCenter(region).catch(() => null);
    if (center) result = { ...result, center };
  }
  // 경계까지 받은 결과만 오래 저장한다. 중심만 찾은 결과는 다음에 다시 시도한다.
  if (result.geometry) writeCache(key, result);
  else memoryCache.set(key, result);
  return result;
}

/** "평택" · "평택역" · "평택역(경부선)" → "평택역" */
export function stationLabel(name) {
  const base = String(name ?? "").replace(/\(.*?\)/g, "").replace(/\s+\d+호선$|\s+[가-힣A-Za-z]+선$/, "").trim();
  if (!base) return "";
  return base.endsWith("역") ? base : base + "역";
}

function overpassQuery(geos) {
  const areas = geos.filter((geo) => geo.relationId).map((geo) => `area(id:${3600000000 + geo.relationId})`);
  const arounds = geos.filter((geo) => !geo.relationId && geo.center).map((geo) => `(around:9000,${geo.center[0]},${geo.center[1]})`);
  const selectors = ['node["railway"="station"]["name"]', 'node["place"~"^(suburb|quarter|town)$"]["name"]'];
  const regionSet = areas.length ? `(${areas.join(";")};)->.regions;` : "";
  const body = [
    ...(areas.length ? selectors.map((selector) => `${selector}(area.regions);`) : []),
    ...arounds.flatMap((around) => selectors.map((selector) => `${selector}${around};`)),
  ];
  return `[out:json][timeout:25];${regionSet}(${body.join("")});out body;`;
}

async function overpassCandidates(geos) {
  const query = overpassQuery(geos);
  // 공용 Overpass 서버는 붐빌 때가 많아 두 서버에 함께 묻고, 10초 안에 먼저 답한 쪽을 쓴다.
  const data = await Promise.any(OVERPASS_URLS.map((url) => fetchJson(url, { method: "POST", body: new URLSearchParams({ data: query }) }, 10000)))
    .catch(() => { throw new Error("생활권 후보를 불러오지 못했어요."); });
  return (data.elements ?? []).map((element) => {
    const tags = element.tags ?? {};
    const rawName = tags["name:ko"] || tags.name;
    const station = tags.railway === "station";
    return {
      id: `osm-${element.id}`,
      kind: station ? "station" : "place",
      baseName: station ? stationLabel(rawName) : rawName,
      at: [element.lat, element.lon],
      subway: tags.station === "subway",
    };
  });
}

async function kakaoStationCandidates(geos) {
  const kakao = await loadKakaoMaps();
  const search = (center) => new Promise((resolve) => {
    new kakao.maps.services.Places().categorySearch("SW8", (results, status) => {
      resolve(status === kakao.maps.services.Status.OK ? results : []);
    }, { location: new kakao.maps.LatLng(center[0], center[1]), radius: 15000, size: 15 });
  });
  const pages = await Promise.all(geos.filter((geo) => geo.center).map((geo) => search(geo.center)));
  return pages.flat().map((place) => ({
    id: `kakao-${place.id}`,
    kind: "station",
    baseName: stationLabel(place.place_name.split(" ")[0]),
    at: [Number(place.y), Number(place.x)],
    subway: true,
  }));
}

function regionOf(at, geos) {
  return geos.find((geo) => geo.geometry && pointInGeometry(at, geo.geometry))
    ?? geos.filter((geo) => geo.center).sort((a, b) => distanceKm(at, a.center) - distanceKm(at, b.center))[0]
    ?? null;
}

const KIND_ORDER = { station: 0, place: 1, grid: 2 };

/** 같은 이름이거나 너무 가까운 후보는 하나만 남긴다(역 → 동 → 격자 순으로 남긴다). */
function dedupe(candidates) {
  const sorted = [...candidates].sort((a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind]);
  const kept = [];
  for (const candidate of sorted) {
    if (!candidate.baseName) continue;
    // 격자 후보는 이름을 나중에 붙이므로 거리로만 겹침을 판단한다.
    const sameName = (item) => candidate.kind !== "grid" && item.kind !== "grid" && item.baseName === candidate.baseName;
    if (kept.some((item) => sameName(item) || distanceKm(item.at, candidate.at) < 1.2)) continue;
    kept.push(candidate);
  }
  return kept;
}

const DIRECTIONS = ["북부", "북동부", "동부", "남동부", "남부", "남서부", "서부", "북서부"];

/** 이름을 못 찾을 때 쓰는 이름: "평택시 북동부" */
function directionName(geo, at) {
  const regionName = geo.region.sigungu || geo.region.sido;
  if (!geo.center || distanceKm(geo.center, at) < 2) return regionName + " 중심";
  const dy = at[0] - geo.center[0];
  const dx = (at[1] - geo.center[1]) * Math.cos((at[0] * Math.PI) / 180);
  const angle = ((Math.atan2(dx, dy) * 180) / Math.PI + 360) % 360;
  return regionName + " " + DIRECTIONS[Math.round(angle / 45) % 8];
}

/** 경계 안을 spacingKm 간격 격자로 훑은 점. 경계가 없으면 중심과 주변 4km 여섯 점. */
function gridPoints(geo, spacingKm = 3) {
  if (!geo.geometry) {
    if (!geo.center) return [];
    const [lat, lng] = geo.center;
    return [geo.center, ...Array.from({ length: 6 }, (_, index) => {
      const angle = (index / 6) * Math.PI * 2;
      return [lat + (4 / 111) * Math.cos(angle), lng + (4 / (111 * Math.cos((lat * Math.PI) / 180))) * Math.sin(angle)];
    })];
  }
  const outers = geo.geometry.type === "Polygon" ? [geo.geometry.coordinates[0]] : geo.geometry.coordinates.map((polygon) => polygon[0]);
  const all = outers.flat();
  const lats = all.map(([, lat]) => lat);
  const lngs = all.map(([lng]) => lng);
  const [minLat, maxLat, minLng, maxLng] = [Math.min(...lats), Math.max(...lats), Math.min(...lngs), Math.max(...lngs)];
  const latStep = spacingKm / 111;
  const lngStep = spacingKm / (111 * Math.cos((((minLat + maxLat) / 2) * Math.PI) / 180));
  const points = [];
  for (let lat = minLat + latStep / 2; lat < maxLat; lat += latStep) {
    for (let lng = minLng + lngStep / 2; lng < maxLng; lng += lngStep) {
      if (pointInGeometry([lat, lng], geo.geometry)) points.push([lat, lng]);
    }
  }
  if (!points.length && geo.center) points.push(geo.center);
  return points;
}

function gridCandidates(geos) {
  return geos.flatMap((geo) => gridPoints(geo).map((at, index) => ({
    id: `grid-${geo.key}-${index}`, kind: "grid", baseName: directionName(geo, at), at, subway: false, needsName: true,
  })));
}

/**
 * 지역(경계) 안의 생활권 후보: 기차·지하철역을 먼저, 역이 적으면 동·읍 중심과 경계 안 격자 점을 함께 쓴다.
 * 격자 후보는 needsName이 붙어 있으니 추린 뒤 nameCandidates로 동 이름을 붙인다.
 * @param geos fetchRegionGeo 결과 목록
 */
export async function fetchLivingAreaCandidates(geos) {
  const usable = geos.filter((geo) => geo.relationId || geo.center);
  if (!usable.length) return [];
  const key = "areas:" + usable.map((geo) => geo.relationId ?? geo.center.map((value) => value.toFixed(3)).join(",")).sort().join("|");
  const cached = readCache(key);
  if (cached) return cached;

  let raw = [];
  let fromOsm = false;
  try {
    raw = await overpassCandidates(usable);
    fromOsm = true;
  } catch {
    raw = await kakaoStationCandidates(usable).catch(() => []);
  }
  const insideRegion = (candidate) => {
    const geo = regionOf(candidate.at, usable);
    return geo && (!geo.geometry || pointInGeometry(candidate.at, geo.geometry));
  };
  let picked = dedupe(raw.filter(insideRegion));
  // 역·동이 적으면(통신 실패 포함) 경계 안 격자 점으로 채워 생활권 3곳을 고를 수 있게 한다.
  if (picked.length < AREA_COUNT * 2) picked = dedupe([...picked, ...gridCandidates(usable)]);
  const candidates = picked.map((candidate) => {
    const geo = regionOf(candidate.at, usable);
    return {
      ...candidate,
      regionKey: geo.key,
      regionLabel: geo.label,
      name: candidate.kind === "station" ? candidate.baseName + "권" : candidate.baseName + " 생활권",
    };
  });
  if (fromOsm && candidates.length) writeCache(key, candidates);
  return candidates;
}

async function kakaoDongName(at) {
  const kakao = await loadKakaoMaps();
  const label = await findRegionLabel(kakao, at[0], at[1]);
  return label?.split(" ").at(-1) ?? null;
}

async function nominatimDongName(at) {
  const parameters = new URLSearchParams({ lat: String(at[0]), lon: String(at[1]), format: "jsonv2", zoom: "14", "accept-language": "ko" });
  const result = await queueNominatim(() => fetchJson(`${NOMINATIM_REVERSE_URL}?${parameters}`, { headers: { Accept: "application/json" } }, 10000));
  const address = result?.address ?? {};
  return address.quarter || address.suburb || address.neighbourhood || address.village || address.town || null;
}

/**
 * 격자 후보에 동 이름을 붙인다(카카오 → Nominatim → 방위 이름 순).
 * 앞 후보와 같은 동 이름이 되면 방위 이름("평택시 북동부")을 그대로 둔다.
 */
export async function nameCandidates(candidates) {
  const dongs = await Promise.all(candidates.map(async (candidate) => {
    if (!candidate.needsName) return null;
    const key = "name:" + candidate.at.map((value) => value.toFixed(3)).join(",");
    let dong = readCache(key);
    if (dong === undefined) {
      dong = await kakaoDongName(candidate.at).catch(() => null) ?? await nominatimDongName(candidate.at).catch(() => null);
      if (dong) writeCache(key, dong);
    }
    return dong ?? null;
  }));
  const used = new Set(candidates.map((candidate) => candidate.name));
  return candidates.map((candidate, index) => {
    const dong = dongs[index];
    const name = dong ? dong + " 생활권" : null;
    if (!name || used.has(name)) return candidate;
    used.add(name);
    return { ...candidate, baseName: dong, name, needsName: false };
  });
}
