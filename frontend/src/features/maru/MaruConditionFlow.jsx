// 마루 조건 흐름 컴포넌트를 표시합니다.
import React, { useEffect, useMemo, useRef, useState } from "react";
import Skeleton from "../../components/Skeleton";
import { FaBus, FaCoins, FaHome, FaInfoCircle, FaMapMarkerAlt, FaSlidersH, FaTimes, FaTrain } from "react-icons/fa";
import maruImage from "../../assets/maru-beaver.png";
import maruLoadingGif from "../../assets/maru-loading.gif";
import {
  DEAL_TYPES, MAX_TARGET_REGIONS, ROOM_TYPES, createEmptyAnswers, formatRegionShort, loadMoveConditions,
  normalizeAnswers, regionKey, subscribeMoveConditions, updateMoveConditions,
} from "../../utils/conditionsStore";
import { loadKakaoMaps } from "../../utils/loadKakaoMaps";
import { fetchListings } from "../../utils/loadListings";
import { recordRecentRegion } from "../../utils/recentRegionsStore";
import { fetchLivingAreaCandidates, fetchRegionGeo, nameCandidates } from "../../utils/regionGeo";
import { snapListingsToBuildings } from "../../utils/snapListingsToBuildings";
import { RegionSearch } from "../onboarding/RegionField";
import {
  AREA_COUNT, AREA_RADIUS_KM, HIGHLIGHT_COUNT, LISTINGS_PER_AREA, MAX_PICKED, conditionsCriteria, distanceKm,
  estimateCommuteMinutes, money, rankListings, rankLivingAreas, scoreLivingArea, shortlistCandidates,
} from "./livingAreas";
import "./MaruConditionFlow.css";

// 이사 여정 > 마루와 동네 찾기
// 1) 로그인 후 입력한 이사 조건을 불러와 "이 조건을 사용할까요?"를 묻는다(지도: 시군구 경계).
// 2) [조건 수정]으로 이번 추천에 쓸 조건을 직접 고칠 수 있다.
// 3) 추천 생활권 3곳을 반경 5km 원으로 보여 준다.
// 4) 생활권을 고르면 조건에 가장 맞는 매물 5곳을 하이라이트하고 추천 이유를 보여 준다.

// ─── 데이터 ────────────────────────────────────────────────

function useSavedConditions() {
  const [saved, setSaved] = useState(loadMoveConditions);
  useEffect(() => subscribeMoveConditions(() => setSaved(loadMoveConditions())), []);
  return saved;
}

const hasLocation = (conditions) => Boolean(conditions?.workRegion || conditions?.targetRegions?.length);

/** 지도에 경계로 그릴 지역: 근무지 + 희망 거주 지역 */
function mapRegions(conditions) {
  if (!conditions) return [];
  const work = conditions.workRegion;
  const targets = conditions.targetRegions ?? [];
  const items = targets.map((region) => ({
    region,
    role: work && regionKey(work) === regionKey(region) ? "both" : "target",
  }));
  if (work && !items.some((item) => item.role === "both")) items.unshift({ region: work, role: "work" });
  return items;
}

function useRegionGeos(regions) {
  const keys = regions.map(regionKey).join(";");
  const [geos, setGeos] = useState({});
  const [pending, setPending] = useState(0);
  useEffect(() => {
    let cancelled = false;
    setPending(regions.length);
    for (const region of regions) {
      fetchRegionGeo(region)
        .then((geo) => { if (!cancelled) setGeos((current) => ({ ...current, [geo.key]: geo })); })
        .catch(() => undefined)
        .finally(() => { if (!cancelled) setPending((count) => Math.max(0, count - 1)); });
    }
    return () => { cancelled = true; };
    // regions는 keys가 같으면 같은 지역이다.
  }, [keys]); // eslint-disable-line react-hooks/exhaustive-deps
  return { geos, loading: pending > 0 };
}

// 매물은 query·좌표로 정해진다. query에 이름 대신 후보 id를 써서, 나중에 동 이름을 붙여도 같은 매물이 나오게 한다.
const listingLocation = (area) => ({
  query: `${area.regionLabel} ${area.id}`,
  lat: area.at[0],
  lng: area.at[1],
  address: `${area.regionLabel} ${area.baseName}`,
  placeName: area.name,
});

const analysisKeyOf = (conditions) => JSON.stringify([
  conditions.workRegion, conditions.targetRegions, conditions.dealType, conditions.rentBudget,
  conditions.depositBudget, conditions.maxCommute, conditions.roomTypes, conditions.weights,
]);

async function analyzeLivingAreas(conditions, onProgress) {
  const criteria = conditionsCriteria(conditions);
  const work = conditions.workRegion;
  const targets = conditions.targetRegions;
  onProgress("지역 경계를 확인하고 있어요");
  const workGeo = work ? await fetchRegionGeo(work) : null;
  const searchGeos = targets.length ? await Promise.all(targets.map(fetchRegionGeo)) : [workGeo];
  onProgress("역과 동네 중심으로 생활권 후보를 찾고 있어요");
  let candidates = await fetchLivingAreaCandidates(searchGeos);
  if (candidates.length < AREA_COUNT && workGeo && !searchGeos.some((geo) => geo.key === workGeo.key)) {
    candidates = await fetchLivingAreaCandidates([...searchGeos, workGeo]);
  }
  const context = {
    criteria, weights: conditions.weights, workCenter: workGeo?.center ?? null, targetKeys: targets.map(regionKey),
  };
  const shortlist = shortlistCandidates(candidates, context);
  onProgress(`후보 ${shortlist.length}곳의 매물을 조건과 비교하고 있어요`);
  const scored = await Promise.all(shortlist.map(async (candidate) => scoreLivingArea(candidate, {
    ...context, listings: await fetchListings(listingLocation(candidate), LISTINGS_PER_AREA),
  })));
  // 동 이름은 최종 3곳에만 붙인다(이름 찾기 요청을 줄이려고).
  return { areas: await nameCandidates(rankLivingAreas(scored)), workGeo, criteria };
}

const analysisCache = new Map();

function useLivingAreas(conditions, enabled) {
  const key = conditions && enabled ? analysisKeyOf(conditions) : "";
  const [state, setState] = useState({ key: "", status: "idle" });
  const [attempt, setAttempt] = useState(0);
  const progress = useRef(null);
  progress.current = (step) => setState((current) => (current.status === "loading" ? { ...current, progress: step } : current));

  useEffect(() => {
    if (!key) return undefined;
    let cancelled = false;
    let promise = analysisCache.get(key);
    if (!promise) {
      promise = analyzeLivingAreas(conditions, (step) => progress.current?.(step));
      analysisCache.set(key, promise);
      promise.catch(() => analysisCache.delete(key));
    }
    setState({ key, status: "loading", progress: "마루가 조건을 살펴보고 있어요" });
    promise.then(
      (result) => { if (!cancelled) setState({ key, status: "done", ...result }); },
      () => { if (!cancelled) setState({ key, status: "error" }); },
    );
    return () => { cancelled = true; };
  }, [key, attempt]); // eslint-disable-line react-hooks/exhaustive-deps

  const current = state.key === key ? state : { status: key ? "loading" : "idle" };
  return [current, () => setAttempt((value) => value + 1)];
}

const listingCache = new Map();

function useAreaListings(area) {
  const [state, setState] = useState({ id: null, listings: [] });
  useEffect(() => {
    if (!area) return undefined;
    let cancelled = false;
    let promise = listingCache.get(area.id);
    if (!promise) {
      const location = listingLocation(area);
      promise = fetchListings(location, LISTINGS_PER_AREA)
        .then((items) => snapListingsToBuildings(items, location).catch(() => items));
      listingCache.set(area.id, promise);
      promise.catch(() => listingCache.delete(area.id));
    }
    promise.then(
      (listings) => { if (!cancelled) setState({ id: area.id, listings, error: false }); },
      () => { if (!cancelled) setState({ id: area.id, listings: [], error: true }); },
    );
    return () => { cancelled = true; };
  }, [area]);
  return area && state.id === area.id ? { loading: false, ...state } : { loading: Boolean(area), listings: [] };
}

// ─── 지도 ─────────────────────────────────────────────────

const COLORS = { primary: "#383633", strong: "#2a2826", work: "#8F6234", workFill: "#D6B98C" };
const KOREA_CENTER = [36.4, 127.8];
const KOREA_LEVEL = 13;

// GeoJSON Polygon / MultiPolygon → 다각형별 고리 배열 목록
function geometryPolygons(geometry) {
  if (geometry?.type === "Polygon") return [geometry.coordinates];
  if (geometry?.type === "MultiPolygon") return geometry.coordinates;
  return [];
}

function node(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  // 지역·역 이름은 외부 지도 데이터라 textContent로만 넣는다.
  if (text != null) element.textContent = text;
  return element;
}

function ConditionMap({
  mode, boundaries = [], workCenter, workLabel, areas = [], activeAreaId, onAreaClick, onAreaHover,
  listingArea, listings = [], activeListingId, onListingClick, status,
}) {
  const element = useRef(null);
  const resources = useRef(null);
  const handlers = useRef({});
  const lastView = useRef("");
  const refit = useRef(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    handlers.current = { onAreaClick, onAreaHover, onListingClick };
  }, [onAreaClick, onAreaHover, onListingClick]);

  useEffect(() => {
    let active = true;
    let observer;
    let frame;
    loadKakaoMaps().then((kakao) => {
      if (!active || !element.current) return;
      const map = new kakao.maps.Map(element.current, { center: new kakao.maps.LatLng(...KOREA_CENTER), level: KOREA_LEVEL });
      map.setMaxLevel(KOREA_LEVEL);
      map.addControl(new kakao.maps.ZoomControl(), kakao.maps.ControlPosition.TOPRIGHT);
      resources.current = { kakao, map, items: [] };
      observer = new ResizeObserver(() => {
        cancelAnimationFrame(frame);
        frame = requestAnimationFrame(() => {
          map.relayout();
          refit.current?.();
        });
      });
      observer.observe(element.current);
      setReady(true);
    }).catch(() => {
      if (active) setError("지도를 불러오지 못했어요. 왼쪽 목록으로 결과를 확인할 수 있어요.");
    });
    return () => {
      active = false;
      cancelAnimationFrame(frame);
      observer?.disconnect();
      resources.current?.items.forEach((item) => item.setMap(null));
      resources.current = null;
    };
  }, []);

  useEffect(() => {
    if (!ready || !resources.current) return;
    const { kakao, map } = resources.current;
    resources.current.items.forEach((item) => item.setMap(null));
    const items = [];
    resources.current.items = items;
    const latLng = ([lat, lng]) => new kakao.maps.LatLng(lat, lng);
    const bounds = new kakao.maps.LatLngBounds();
    const extend = (at) => bounds.extend(latLng(at));
    const extendCircle = ([lat, lng], km) => {
      const dLat = km / 111.32;
      const dLng = km / (111.32 * Math.cos((lat * Math.PI) / 180));
      extend([lat - dLat, lng - dLng]);
      extend([lat + dLat, lng + dLng]);
    };
    const addLabel = (at, content, { title, click, hover, z = 0 } = {}) => {
      // CSS가 앵커 기준 transform으로 위치를 잡으므로 크기 0인 래퍼를 좌표에 둔다.
      const anchor = node("div", "mcf-anchor");
      anchor.append(content);
      if (title) anchor.title = title;
      if (click) {
        anchor.setAttribute("role", "button");
        anchor.tabIndex = 0;
        if (title) anchor.setAttribute("aria-label", title);
        anchor.addEventListener("click", click);
        anchor.addEventListener("keydown", (event) => {
          if (event.key !== "Enter" && event.key !== " ") return;
          event.preventDefault();
          click();
        });
      }
      if (hover) anchor.addEventListener("mouseenter", hover);
      const overlay = new kakao.maps.CustomOverlay({ position: latLng(at), content: anchor, xAnchor: 0, yAnchor: 0, zIndex: z, clickable: Boolean(click) });
      overlay.setMap(map);
      items.push(overlay);
      return overlay;
    };
    const addCircle = (at, options) => {
      const circle = new kakao.maps.Circle({ center: latLng(at), radius: AREA_RADIUS_KM * 1000, strokeOpacity: 0.9, ...options });
      circle.setMap(map);
      items.push(circle);
      return circle;
    };
    const workMarker = () => {
      if (!workCenter) return;
      const badge = node("span", "mcf-work-label");
      badge.append(node("b", null, "근무지"), node("span", null, workLabel ?? ""));
      addLabel(workCenter, badge, { z: 200 });
    };

    if (mode === "boundary") {
      for (const item of boundaries) {
        if (item.geometry) {
          const work = item.role === "work";
          for (const rings of geometryPolygons(item.geometry)) {
            // GeoJSON 좌표는 [경도, 위도] 순서
            const path = rings.map((ring) => ring.map(([lng, lat]) => latLng([lat, lng])));
            rings[0]?.forEach(([lng, lat]) => extend([lat, lng]));
            const polygon = new kakao.maps.Polygon({
              path, strokeColor: work ? COLORS.work : COLORS.strong, strokeWeight: work ? 2 : 2.5, strokeOpacity: 0.9,
              fillColor: work ? COLORS.workFill : COLORS.primary, fillOpacity: work ? 0.22 : 0.12,
            });
            polygon.setMap(map);
            items.push(polygon);
          }
        }
        if (item.center) {
          const label = node("span", "mcf-region-label " + item.role);
          label.append(node("b", null, item.role === "work" ? "근무지" : item.role === "both" ? "근무지·희망" : "희망 지역"), node("span", null, item.label));
          addLabel(item.center, label, { title: item.label, z: 100 });
          extend(item.center);
        }
      }
    }

    if (mode === "areas") {
      workMarker();
      if (workCenter) extend(workCenter);
      for (const area of areas) {
        const active = area.id === activeAreaId;
        const circle = addCircle(area.at, {
          strokeColor: area.rank === 1 ? COLORS.strong : COLORS.primary, strokeWeight: active ? 3 : 1.6,
          strokeStyle: active ? "solid" : "dash", fillColor: COLORS.primary, fillOpacity: active ? 0.16 : 0.07,
        });
        kakao.maps.event.addListener(circle, "click", () => handlers.current.onAreaClick?.(area.id));
        kakao.maps.event.addListener(circle, "mouseover", () => handlers.current.onAreaHover?.(area.id));
        extendCircle(area.at, AREA_RADIUS_KM);
        const label = node("span", "mcf-area-label" + (active ? " active" : ""));
        label.append(node("b", null, String(area.rank)), node("span", null, area.name));
        addLabel(area.at, label, {
          title: `${area.rank}순위 ${area.name} 매물 보기`, z: active ? 800 : 400,
          click: () => handlers.current.onAreaClick?.(area.id), hover: () => handlers.current.onAreaHover?.(area.id),
        });
      }
    }

    if (mode === "listings" && listingArea) {
      workMarker();
      addCircle(listingArea.at, { strokeColor: COLORS.primary, strokeWeight: 1.2, strokeStyle: "dash", fillColor: COLORS.primary, fillOpacity: 0.04 });
      addLabel(listingArea.at, node("span", "mcf-center-label", listingArea.name), { z: 100 });
      extend(listingArea.at);
      for (const item of listings.filter((entry) => !entry.rank)) {
        const { listing } = item.entry;
        addLabel([listing.lat, listing.lng], node("span", "mcf-dot"), { title: listing.title, z: 0 });
      }
      for (const item of listings.filter((entry) => entry.rank)) {
        const { listing } = item.entry;
        const active = listing.id === activeListingId;
        const pin = node("span", "mcf-pin" + (active ? " active" : "") + (item.entry.matched ? "" : " partial"));
        pin.append(node("span", null, String(item.rank)));
        addLabel([listing.lat, listing.lng], pin, {
          title: `${item.rank}. ${listing.title}`, z: active ? 1000 : 600,
          click: () => handlers.current.onListingClick?.(listing.id),
        });
        extend([listing.lat, listing.lng]);
      }
    }

    const fit = () => {
      if (bounds.isEmpty()) {
        map.setLevel(KOREA_LEVEL);
        map.setCenter(latLng(KOREA_CENTER));
        return;
      }
      const pad = mode === "listings" ? 60 : 30;
      map.setBounds(bounds, pad, pad, pad, pad);
      // 너무 가까이 확대되지 않도록 단계별 최소 레벨(카카오는 숫자가 클수록 넓게 보임)
      const minLevel = mode === "listings" ? 4 : mode === "areas" ? 7 : 8;
      if (map.getLevel() < minLevel) map.setLevel(minLevel);
    };
    refit.current = fit;
    const viewKey = JSON.stringify([mode, boundaries.map((item) => [item.key, Boolean(item.geometry)]), areas.map((area) => area.id), listingArea?.id, listings.length]);
    if (lastView.current !== viewKey) {
      lastView.current = viewKey;
      map.relayout();
      fit();
    }
  }, [ready, mode, boundaries, workCenter, workLabel, areas, activeAreaId, listingArea, listings, activeListingId]);

  return (
    <div className="mcf-map-wrap">
      <div ref={element} className="mcf-map" aria-label="동네 찾기 지도" />
      {!ready && !error && <Skeleton variant="fill" className="sk-map" label="지도를 불러오고 있어요." />}
      {mode === "boundary" && boundaries.length > 0 && (
        <div className="mcf-legend" aria-hidden="true">
          <span><i className="work" />근무지</span><span><i className="target" />희망 거주 지역</span>
        </div>
      )}
      {mode === "areas" && areas.length > 0 && <div className="mcf-legend" aria-hidden="true"><span><i className="circle" />생활권 반경 {AREA_RADIUS_KM}km</span></div>}
      {mode === "listings" && <div className="mcf-legend" aria-hidden="true"><span><i className="pin" />마루 추천 {HIGHLIGHT_COUNT}곳</span><span><i className="dot" />그 외 매물</span></div>}
      {status && <p className="mcf-map-status" role="status">{status}</p>}
      {error && <p className="mcf-map-error" role="status">{error}</p>}
    </div>
  );
}

// ─── 조건 확인·수정 ─────────────────────────────────────────

function conditionRows(conditions) {
  const lease = conditions.dealType ?? "월세";
  const rows = [
    ["근무지", conditions.workRegion ? formatRegionShort(conditions.workRegion) : null],
    ["희망 거주 지역", conditions.targetRegions.length ? conditions.targetRegions.map(formatRegionShort).join(", ") : null],
    ["거래 유형", conditions.dealType],
  ];
  if (lease === "전세") rows.push(["전세 보증금 한도", conditions.depositBudget != null ? money(conditions.depositBudget) : null]);
  else rows.push(["월세 한도", conditions.rentBudget != null ? `월 ${money(conditions.rentBudget)}` : null], ["보증금 한도", conditions.depositBudget != null ? money(conditions.depositBudget) : null]);
  rows.push(["통근 허용", conditions.maxCommute != null ? `편도 ${conditions.maxCommute}분` : null], ["방 구조", conditions.roomTypes.length ? conditions.roomTypes.join(", ") : null]);
  return rows;
}

function ConditionTable({ conditions }) {
  return (
    <dl className="mcf-table">
      {conditionRows(conditions).map(([label, value]) => (
        <div key={label}><dt>{label}</dt><dd className={value ? "" : "empty"}>{value ?? "입력하지 않음"}</dd></div>
      ))}
    </dl>
  );
}

function RegionChip({ region, onRemove }) {
  return (
    <span className="mcf-chip">
      {formatRegionShort(region)}
      <button type="button" onClick={onRemove} aria-label={formatRegionShort(region) + " 빼기"}><FaTimes aria-hidden="true" /></button>
    </span>
  );
}

const toNumber = (value) => (value === "" ? null : Math.max(0, Math.round(Number(value))));

function ConditionEditor({ draft, onChange, onCancel, onApply }) {
  const [saveToProfile, setSaveToProfile] = useState(false);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const update = (patch) => onChange(normalizeAnswers({ ...draft, ...patch }));
  const lease = draft.dealType ?? "월세";

  async function submit(event) {
    event.preventDefault();
    if (savingRef.current) return;
    if (!hasLocation(draft)) {
      setError("근무지나 희망 거주 지역 중 하나는 입력해 주세요.");
      return;
    }
    savingRef.current = true;
    setSaving(true);
    try {
      const saved = await onApply(draft, saveToProfile);
      if (!saved) setError("서버에 저장하지 못했어요. 연결을 확인하고 다시 시도해 주세요.");
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  return (
    <form className="mcf-editor" onSubmit={submit}>
      <h2>추천 조건 직접 수정</h2>
      <p>바꾼 조건은 이번 추천에 바로 적용돼요. 지도에서 지역 경계를 함께 확인하세요.</p>

      <fieldset>
        <legend>근무지</legend>
        {draft.workRegion && <div className="mcf-chips"><RegionChip region={draft.workRegion} onRemove={() => update({ workRegion: null })} /></div>}
        <RegionSearch placeholder={draft.workRegion ? "다른 근무지 검색" : "근무지 시·군·구 검색 (예: 평택)"}
          onPick={(region) => update({ workRegion: region, maxCommute: draft.maxCommute ?? 40 })} />
      </fieldset>

      <fieldset>
        <legend>희망 거주 지역 <small>최대 {MAX_TARGET_REGIONS}곳</small></legend>
        {draft.targetRegions.length > 0 && <div className="mcf-chips">
          {draft.targetRegions.map((region) => <RegionChip key={regionKey(region)} region={region}
            onRemove={() => update({ targetRegions: draft.targetRegions.filter((item) => regionKey(item) !== regionKey(region)) })} />)}
        </div>}
        {draft.targetRegions.length < MAX_TARGET_REGIONS && <RegionSearch exclude={draft.targetRegions} placeholder="살고 싶은 시·군·구 검색"
          onPick={(region) => update({ targetRegions: [...draft.targetRegions, region] })} />}
      </fieldset>

      <fieldset>
        <legend>거래 유형</legend>
        <div className="mcf-segment">
          {DEAL_TYPES.map((type) => <button key={type} type="button" aria-pressed={lease === type} onClick={() => update({ dealType: type })}>{type}</button>)}
        </div>
      </fieldset>

      <div className="mcf-field-row">
        {lease === "월세" && <label>월세 한도 (만 원)
          <input type="number" min="0" max="1000" inputMode="numeric" value={draft.rentBudget ?? ""} onChange={(event) => update({ rentBudget: toNumber(event.target.value) })} />
        </label>}
        <label>{lease === "전세" ? "전세 보증금 한도 (만 원)" : "보증금 한도 (만 원)"}
          <input type="number" min="0" max="1000000" inputMode="numeric" value={draft.depositBudget ?? ""} onChange={(event) => update({ depositBudget: toNumber(event.target.value) })} />
        </label>
      </div>

      <label className="mcf-range">통근 허용 · 편도 <b>{draft.maxCommute ?? "-"}분</b>
        <input type="range" min="10" max="120" step="5" value={draft.maxCommute ?? 40} onChange={(event) => update({ maxCommute: Number(event.target.value) })} />
      </label>

      <fieldset>
        <legend>방 구조</legend>
        <div className="mcf-segment">
          {ROOM_TYPES.map((type) => {
            const on = draft.roomTypes.includes(type);
            return <button key={type} type="button" aria-pressed={on}
              onClick={() => update({ roomTypes: on ? draft.roomTypes.filter((item) => item !== type) : [...draft.roomTypes, type] })}>{type}</button>;
          })}
        </div>
      </fieldset>

      <label className="mcf-check"><input type="checkbox" checked={saveToProfile} onChange={(event) => setSaveToProfile(event.target.checked)} />마이페이지의 내 이사 조건에도 저장하기</label>
      {error && <p className="mcf-error" role="alert">{error}</p>}
      <div className="mcf-buttons">
        <button type="button" className="mcf-secondary" onClick={onCancel} disabled={saving}>취소</button>
        <button type="submit" className="mcf-primary" disabled={saving}>{saving ? "저장 중…" : "이 조건으로 적용"}</button>
      </div>
    </form>
  );
}

// ─── 추천 생활권 ────────────────────────────────────────────

const chipIcons = { commute: FaBus, home: FaHome, pin: FaMapMarkerAlt, money: FaCoins, train: FaTrain };

function AreaCard({ area, active, onOpen, onHover }) {
  return (
    <li className={"mcf-area" + (area.rank === 1 ? " first" : "") + (active ? " active" : "")} onMouseEnter={() => onHover(area.id)}>
      <header>
        <span className="mcf-rank">{area.rank}순위</span>
        <h3>{area.name}</h3>
        <small>{area.regionLabel}</small>
      </header>
      <ul className="mcf-area-chips">
        {area.chips.map((chip) => {
          const Icon = chipIcons[chip.icon] ?? FaInfoCircle;
          return <li key={chip.text} className={chip.strong ? "strong" : ""}><Icon aria-hidden="true" />{chip.text}</li>;
        })}
      </ul>
      <div className="mcf-area-foot">
        <p><span className="mcf-reason-tag">이유</span>{area.reason}</p>
        <button type="button" className="mcf-primary" onClick={() => onOpen(area.id)} aria-label={`${area.name} 매물 보기`}>매물 보기</button>
      </div>
    </li>
  );
}

// ─── 생활권 매물 ────────────────────────────────────────────

function ListingCard({ item, workCenter, checked, onToggle, active, onHover, cardRef }) {
  const { entry, rank } = item;
  const { listing } = entry;
  const commute = workCenter ? estimateCommuteMinutes(distanceKm([listing.lat, listing.lng], workCenter)) : null;
  const badge = !entry.matched ? ["조건 일부 다름", "warn"] : entry.warnings.length ? ["관리비 확인 필요", "warn"] : ["조건 일치", "ok"];
  return (
    <li ref={cardRef} className={"mcf-listing" + (checked ? " checked" : "") + (active ? " active" : "")} onMouseEnter={() => onHover(listing.id)}>
      <div className="mcf-thumb" aria-hidden="true"><span>{rank}</span><FaHome /><small>{listing.roomType}</small></div>
      <div className="mcf-listing-body">
        <header>
          <h3>{listing.title}</h3>
          <span className={"mcf-badge " + badge[1]}>{badge[0]}</span>
        </header>
        <ul className="mcf-facts">
          <li>보증금 <b>{money(listing.deposit)}</b></li>
          <li>월세 <b>{listing.rent}만 원</b></li>
          {listing.maintenance != null ? <li>관리비 <b>{listing.maintenance}만 원</b></li> : <li className="warn">관리비 미입력</li>}
          {commute != null && <li><FaBus aria-hidden="true" />통근 약 {commute}분</li>}
          <li><FaHome aria-hidden="true" />{listing.roomType} · {listing.area}㎡</li>
        </ul>
        <p className="mcf-why"><b>추천 이유</b>{entry.reasons.slice(0, 3).join(" · ") || "조건과 가장 가까운 매물이에요"}</p>
        {(entry.failures.length > 0 || entry.warnings.length > 0) && <p className="mcf-why warn"><b>확인 필요</b>{[...entry.failures, ...entry.warnings].join(" · ")}</p>}
      </div>
      <label className="mcf-pick">
        <input type="checkbox" checked={checked} onChange={onToggle} />
        <span className="sr-only">{listing.title} 비교에 담기</span>
      </label>
    </li>
  );
}

// ─── 화면 ──────────────────────────────────────────────────

function Profile({ text }) {
  return <div className="mcf-profile"><img src={maruImage} alt="" /><div><strong>마루</strong><p>{text}</p></div></div>;
}

function summaryText(conditions) {
  const criteria = conditionsCriteria(conditions);
  return [
    conditions.workRegion ? "근무지 " + formatRegionShort(conditions.workRegion) : null,
    criteria.rentBudget != null ? `월세 ${criteria.rentBudget}만 원 이하` : criteria.depositBudget != null ? `보증금 ${money(criteria.depositBudget)} 이하` : null,
    criteria.maxCommute != null ? `통근 ${criteria.maxCommute}분 이내` : null,
    criteria.rooms.length ? criteria.rooms.join("·") : null,
  ].filter(Boolean);
}

const NO_IGNORE = [];
const EMPTY_CONDITIONS = createEmptyAnswers();
// "이 조건으로 추천받기" 직후 마루 로딩 화면: 최소 3초 보여 주고, 생활권 분석이 끝나면 닫는다.
// 분석이 오래 걸려도 INTRO_MAX_MS가 지나면 다음 화면으로 넘어가 진행 상황을 보여 준다.
const INTRO_MS = 3000;
const INTRO_MAX_MS = 30000;

export default function MaruConditionFlow({ flow, onFlowChange, onBack, onSaveNeighborhood }) {
  const { phase = "confirm", overrides = null, areaId = null, picked = null, ignore = NO_IGNORE } = flow ?? {};
  const saved = useSavedConditions();
  const conditions = overrides ?? saved;
  const [draft, setDraft] = useState(null);
  const [hoverArea, setHoverArea] = useState(null);
  const [activeListing, setActiveListing] = useState(null);
  const [pickHint, setPickHint] = useState("");
  // intro: null(꺼짐) | "min"(최소 시간 대기 중) | "wait"(최소 시간 지남, 분석 대기 중)
  const [intro, setIntro] = useState(null);
  const introTimers = useRef([]);
  const cardRefs = useRef({});
  useEffect(() => () => introTimers.current.forEach(clearTimeout), []);

  const editing = phase === "edit";
  const shown = editing ? draft ?? conditions ?? EMPTY_CONDITIONS : conditions;
  const regions = useMemo(() => mapRegions(shown), [shown]);
  const { geos, loading: geoLoading } = useRegionGeos(regions.map((item) => item.region));
  const boundaries = useMemo(() => regions.map(({ region, role }) => {
    const geo = geos[regionKey(region)];
    return { key: regionKey(region), role, label: formatRegionShort(region), geometry: geo?.geometry ?? null, center: geo?.center ?? null };
  }), [regions, geos]);
  const missingBoundary = !geoLoading && boundaries.some((item) => item.center && !item.geometry);

  const analyzing = phase === "areas" || phase === "listings";
  // 로딩 화면이 떠 있는 동안 생활권 분석을 미리 시작한다.
  const [analysis, retry] = useLivingAreas(conditions, (analyzing || Boolean(intro)) && hasLocation(conditions));
  const areas = useMemo(() => analysis.areas ?? [], [analysis.areas]);
  const area = phase === "listings" ? areas.find((item) => item.id === areaId) ?? null : null;
  const workCenter = analysis.workGeo?.center ?? null;
  const workLabel = conditions?.workRegion ? formatRegionShort(conditions.workRegion) : "";
  const criteria = useMemo(() => conditionsCriteria(conditions), [conditions]);
  const { listings, loading: listingsLoading, error: listingsError } = useAreaListings(area);
  const ranked = useMemo(() => rankListings(listings, criteria, { ignore }), [listings, criteria, ignore]);
  const highlights = ranked.slice(0, HIGHLIGHT_COUNT);
  const mapListings = useMemo(() => ranked.map((entry, index) => ({ entry, rank: index < HIGHLIGHT_COUNT ? index + 1 : null })), [ranked]);
  const defaultPicked = highlights.filter((entry) => entry.matched).slice(0, 2).map((entry) => entry.listing.id);
  const pickedIds = (picked ?? defaultPicked).filter((id) => listings.some((listing) => listing.id === id));

  useEffect(() => {
    setActiveListing(null);
    setPickHint("");
  }, [areaId]);

  const go = (values) => onFlowChange(values);
  const finishIntro = () => {
    introTimers.current.forEach(clearTimeout);
    introTimers.current = [];
    setIntro(null);
    go({ phase: "areas" });
  };
  const startRecommend = () => {
    if (intro) return;
    setIntro("min");
    introTimers.current = [
      setTimeout(() => setIntro((current) => (current ? "wait" : current)), INTRO_MS),
      setTimeout(() => setIntro((current) => (current ? "timeout" : current)), INTRO_MAX_MS),
    ];
  };
  // 최소 시간이 지났고 분석이 끝났으면(실패 포함) 바로 추천 화면으로 넘어간다.
  useEffect(() => {
    if (intro === "timeout" || (intro === "wait" && analysis.status !== "loading")) finishIntro();
  }, [intro, analysis.status]); // eslint-disable-line react-hooks/exhaustive-deps
  const startEdit = () => {
    setDraft(conditions ?? createEmptyAnswers());
    go({ phase: "edit" });
  };
  const applyEdit = async (next, saveToProfile) => {
    if (saveToProfile) {
      const { workRegion, targetRegions, dealType, rentBudget, depositBudget, maxCommute, roomTypes } = next;
      const result = await updateMoveConditions({ workRegion, targetRegions, dealType, rentBudget, depositBudget, maxCommute, roomTypes });
      if (!result.ok) return false;
    }
    // 마이페이지에 저장하지 않으면 이번 추천에만 쓴다.
    onFlowChange({ phase: "confirm", overrides: saveToProfile ? null : next, areaId: null, picked: null, ignore: [] }, true);
    return true;
  };
  const openArea = (id) => {
    const target = areas.find((item) => item.id === id);
    if (target) recordRecentRegion(`${target.regionLabel} ${target.name}`, "maru");
    go({ phase: "listings", areaId: id, picked: null, ignore: [] });
  };
  const togglePick = (id) => {
    const on = pickedIds.includes(id);
    if (!on && pickedIds.length >= MAX_PICKED) {
      setPickHint(`집 비교는 최대 ${MAX_PICKED}곳까지 담을 수 있어요.`);
      return;
    }
    setPickHint("");
    onFlowChange({ picked: on ? pickedIds.filter((item) => item !== id) : [...pickedIds, id] }, true);
  };
  const toggleIgnore = (key) => onFlowChange({ ignore: ignore.includes(key) ? ignore.filter((item) => item !== key) : [...ignore, key], picked: null }, true);
  const focusListing = (id) => {
    setActiveListing(id);
    cardRefs.current[id]?.scrollIntoView({ block: "nearest", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  };
  const compare = () => {
    const chosen = pickedIds.map((id) => ranked.find((entry) => entry.listing.id === id)).filter(Boolean);
    onSaveNeighborhood?.({
      city: area.regionLabel,
      name: area.name,
      conditions: summaryText(conditions).join(" · "),
      at: area.at,
      criteria: {
        lease: criteria.lease, building: null, room: criteria.rooms.length ? criteria.rooms.join("·") : null,
        budget: criteria.rentBudget, deposit: criteria.depositBudget,
      },
      listings: chosen.map((entry) => ({
        listing: entry.listing,
        note: "마루 추천 · " + (entry.reasons.slice(0, 2).join(" · ") || area.name + " 매물"),
      })),
    });
  };

  const filterChips = [
    criteria.rentBudget != null && { key: "rent", text: `월세 ${criteria.rentBudget}만 원 이하` },
    criteria.depositBudget != null && { key: "deposit", text: `보증금 ${money(criteria.depositBudget)} 이하` },
    criteria.rooms.length > 0 && { key: "room", text: criteria.rooms.join("·") },
  ].filter(Boolean);

  // ── 지도 상태
  const mapMode = phase === "listings" ? "listings" : phase === "areas" ? "areas" : "boundary";
  const mapStatus = mapMode === "boundary" ? (geoLoading ? "지역 경계를 불러오는 중이에요" : missingBoundary ? "경계 정보를 찾지 못한 지역은 중심 위치만 표시했어요" : "")
    : mapMode === "areas" ? (analysis.status === "loading" ? analysis.progress : "")
    : listingsLoading ? "매물 위치를 확인하는 중이에요" : "";

  // ── 왼쪽 패널
  let panel;
  if (phase === "edit") {
    panel = <>
      <Profile text="원하는 조건으로 바꿔서 추천해 드릴게요" />
      <ConditionEditor draft={shown} onChange={setDraft} onCancel={() => go({ phase: "confirm" })} onApply={applyEdit} />
    </>;
  } else if (phase === "confirm") {
    panel = <>
      <Profile text="이사할 동네를 같이 찾아요" />
      {conditions ? <>
        <p className="mcf-kicker">{overrides ? "이번 추천에만 수정한 조건이에요" : "로그인 후 입력한 이사 조건을 불러왔어요"}</p>
        <h2 className="mcf-title">마루가 이 조건으로 추천할게요</h2>
        <ConditionTable conditions={conditions} />
        <p className="mcf-ask"><FaInfoCircle aria-hidden="true" />저장된 이사 조건을 그대로 사용하시겠어요? 바꾸고 싶다면 조건 수정을 눌러 주세요.</p>
        {!hasLocation(conditions) && <p className="mcf-error" role="status">근무지나 희망 거주 지역이 없어 추천할 수 없어요. 조건 수정에서 입력해 주세요.</p>}
        <div className="mcf-buttons">
          <button type="button" className="mcf-secondary" onClick={startEdit}><FaSlidersH aria-hidden="true" />조건 수정</button>
          <button type="button" className="mcf-primary" disabled={!hasLocation(conditions) || Boolean(intro)} onClick={startRecommend}>네, 이 조건으로 추천받기</button>
        </div>
        {overrides && <button type="button" className="mcf-link" onClick={() => onFlowChange({ overrides: null }, true)}>저장된 원래 조건으로 되돌리기</button>}
      </> : <>
        <h2 className="mcf-title">저장된 이사 조건이 없어요</h2>
        <p className="mcf-ask"><FaInfoCircle aria-hidden="true" />로그인 후 기본 정보를 입력했다면 여기에 자동으로 불러와요. 지금 바로 직접 입력할 수도 있어요.</p>
        <div className="mcf-buttons"><button type="button" className="mcf-primary" onClick={startEdit}>조건 직접 입력하기</button></div>
      </>}
    </>;
  } else if (phase === "areas") {
    panel = <>
      <Profile text="조건에 맞는 생활권을 찾았어요" />
      <h2 className="mcf-title">마루가 찾은 추천 생활권</h2>
      {analysis.status === "loading" && <Skeleton variant="area" showLabel label={analysis.progress} />}
      {analysis.status === "error" && <div className="mcf-error" role="alert">
        생활권을 분석하지 못했어요. 네트워크 연결을 확인하고 다시 시도해 주세요.
        <button type="button" className="mcf-secondary" onClick={retry}>다시 시도</button>
      </div>}
      {analysis.status === "done" && (areas.length ? <>
        <ol className="mcf-areas">
          {areas.map((item) => <AreaCard key={item.id} area={item} active={hoverArea === item.id} onOpen={openArea} onHover={setHoverArea} />)}
        </ol>
        {areas.length < AREA_COUNT && <p className="mcf-note">조건 지역 안에서 찾은 생활권이 {areas.length}곳뿐이에요.</p>}
      </> : <p className="mcf-error">조건 지역에서 생활권 후보를 찾지 못했어요. 희망 거주 지역을 넓혀 보세요.</p>)}
      <p className="mcf-note"><FaInfoCircle aria-hidden="true" />통근 시간은 근무지 시·군·구 중심까지 직선거리로 추정했어요. 매물은 시연 데이터예요.</p>
    </>;
  } else if (area) {
    const matchedCount = highlights.filter((entry) => entry.matched).length;
    panel = <div className="mcf-listing-panel">
      <div className="mcf-maru-says"><img src={maruImage} alt="" /><div><strong>마루</strong>
        <p>{listingsLoading ? `${area.name} 매물을 살펴보고 있어요…` : matchedCount
          ? `${area.name}에서 조건에 가장 잘 맞는 매물 ${highlights.length}곳을 골랐어요!`
          : `${area.name}에는 조건을 모두 맞춘 매물이 없어 가장 가까운 매물을 골랐어요.`}</p></div></div>
      <h2 className="mcf-title">{area.name} 조건 일치 매물</h2>
      <div className="mcf-filters" role="group" aria-label="적용 중인 조건 (눌러서 잠시 끄기)">
        <FaSlidersH aria-hidden="true" />
        {filterChips.map((chip) => {
          const off = ignore.includes(chip.key);
          return <button key={chip.key} type="button" aria-pressed={!off} className={off ? "off" : ""} onClick={() => toggleIgnore(chip.key)}
            title={off ? "다시 켜기" : "이 조건 잠시 끄기"}>{chip.text}{off ? " · 꺼짐" : <FaTimes aria-hidden="true" />}</button>;
        })}
        {area.commute != null && <span className="mcf-filter-static">통근 약 {area.commute}분{criteria.maxCommute ? ` (허용 ${criteria.maxCommute}분)` : ""}</span>}
      </div>
      {criteria.lease === "전세" && <p className="mcf-note">전세 매물 데이터가 없어 보증금 한도에 맞는 월세 매물로 보여줘요.</p>}
      {listingsError && <p className="mcf-error">매물을 불러오지 못했어요.</p>}
      {listingsLoading && <Skeleton variant="areaListing" label="매물을 불러오고 있어요." />}
      <ol className="mcf-listings">
        {highlights.map((entry, index) => (
          <ListingCard key={entry.listing.id} item={{ entry, rank: index + 1 }} workCenter={workCenter}
            checked={pickedIds.includes(entry.listing.id)} onToggle={() => togglePick(entry.listing.id)}
            active={activeListing === entry.listing.id} onHover={setActiveListing}
            cardRef={(element) => { cardRefs.current[entry.listing.id] = element; }} />
        ))}
      </ol>
      {ranked.length > HIGHLIGHT_COUNT && <p className="mcf-note">그 외 매물 {ranked.length - HIGHLIGHT_COUNT}곳은 지도에 회색 점으로 표시했어요.</p>}
      <footer className="mcf-compare-bar">
        <p>선택한 매물 <b>{pickedIds.length}개</b><small>최대 {MAX_PICKED}개</small></p>
        {pickHint && <span role="status">{pickHint}</span>}
        <div className="mcf-compare-actions">
          <button type="button" className="mcf-secondary" onClick={() => go({ phase: "areas", areaId: null })}>돌아가기</button>
          <button type="button" className="mcf-primary" disabled={!pickedIds.length || !onSaveNeighborhood} onClick={compare}>비교하기</button>
        </div>
      </footer>
    </div>;
  } else {
    panel = <>
      {analysis.status === "loading" ? <Skeleton variant="area" showLabel label={analysis.progress} />
        : <p className="mcf-loading" role="status">생활권을 찾을 수 없어요.</p>}
      {analysis.status === "done" && <button type="button" className="mcf-secondary" onClick={() => go({ phase: "areas", areaId: null })}>추천 생활권으로</button>}
    </>;
  }

  const summary = analyzing && conditions ? summaryText(conditions) : [];

  return (
    <section className="maru-flow mcf" aria-label="마루 맞춤 분석">
      <div className="maru-toolbar">
        <strong>마루 맞춤 분석</strong>
        <div className="maru-actions">
          {phase !== "confirm" && <button type="button" onClick={() => onFlowChange({ phase: "confirm", areaId: null, picked: null, ignore: [] })}>다시 시작</button>}
          <button type="button" onClick={onBack}>이사 여정으로 돌아가기</button>
        </div>
      </div>
      {summary.length > 0 && <div className="mcf-summary">
        <p>{summary.map((text, index) => <span key={text}>{index > 0 && <i aria-hidden="true">·</i>}{text}</span>)}</p>
        <button type="button" onClick={startEdit}><FaSlidersH aria-hidden="true" />조건 수정</button>
      </div>}
      <div className={"mcf-layout" + (phase === "listings" ? " listings-view" : "")}>
        <div className="mcf-panel">{panel}</div>
        <ConditionMap
          mode={mapMode}
          boundaries={boundaries}
          workCenter={workCenter}
          workLabel={workLabel}
          areas={areas}
          activeAreaId={hoverArea}
          onAreaClick={openArea}
          onAreaHover={setHoverArea}
          listingArea={area}
          listings={mapListings}
          activeListingId={activeListing}
          onListingClick={focusListing}
          status={mapStatus}
        />
      </div>
      {intro && <div className="mcf-intro" role="status" aria-live="polite">
        <img src={maruLoadingGif} alt="마루가 조건에 맞는 생활권을 찾고 있어요" />
        {analysis.status === "loading" && analysis.progress && <p>{analysis.progress}</p>}
      </div>}
    </section>
  );
}
