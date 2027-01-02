/*
 * 마루가 통근·주택·생활환경 질문을 진행하고 후보 동네를 지도와 목록에 표시하는 화면입니다.
 * 일반 분석은 사용자가 고른 근무지를 기준으로 통근 후보와 최종 순위를 조회합니다.
 */
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import Skeleton from "../components/Skeleton";
import { runJourneyEffect } from "../features/journey/journeyOfferClient";
import { flushSync } from "react-dom";
import { FiSearch } from "react-icons/fi";
import maruImage from "../assets/maru-beaver.png";
import {
  addAnswer, answerLabel, areaText, cities, envNames, getQuestion,
  getRecommendations, isSkipped, marketSample, money, names,
  noPreference, priceText, pyeong, step, totalSteps,
} from "../data/maruRecommendation";
import { formatRegionShort, loadMoveConditions, subscribeMoveConditions } from "../utils/conditionsStore";
import { recordRecentRegion } from "../utils/recentRegionsStore";
import { getServerSession } from "../utils/apiClient";
import { loadKakaoMaps } from "../utils/loadKakaoMaps";
import { useCoordinatorCommute } from "../features/maru/useCoordinatorCommute.js";
import CoordinatorCommutePanel from "../features/maru/CoordinatorCommutePanel.jsx";

import "./AiRecommendationPage.css";

function mapLabel(text, className) {
  const label = document.createElement("span");
  label.textContent = text;
  label.className = className;
  return label;
}

function positionPriceCards(map, container, markers) {
  const size = { x: container.clientWidth, y: container.clientHeight };
  const projection = map.getProjection();
  const placed = [];
  for (const { anchor, position: markerPosition } of markers) {
    const { x, y } = projection.containerPointFromCoords(markerPosition);
    if (x < 0 || x > size.x || y < 0 || y > size.y) {
      anchor.style.translate = "";
      continue;
    }
    const width = anchor.offsetWidth;
    const height = anchor.offsetHeight;
    const left = x - width / 2;
    const top = y - height;
    const limitX = value => Math.max(4, Math.min(value, size.x - width - 4));
    const limitY = value => Math.max(52, Math.min(value, size.y - height - 22));
    const xs = [left, ...placed.flatMap(box => [box.x - width - 6, box.right + 6])];
    const ys = [top, ...placed.flatMap(box => [box.y - height - 6, box.bottom + 6])];
    const positions = xs.flatMap(px => ys.map(py => ({ x: limitX(px), y: limitY(py) })));
    const position = positions
      .filter(p => placed.every(box => p.x + width + 3 <= box.x || p.x >= box.right + 3
        || p.y + height + 3 <= box.y || p.y >= box.bottom + 3))
      .sort((a, b) => Math.hypot(a.x - left, a.y - top) - Math.hypot(b.x - left, b.y - top))[0]
      ?? positions[0];
    placed.push({ ...position, right: position.x + width, bottom: position.y + height });
    anchor.style.translate = (position.x - left) + "px " + (position.y - top) + "px";
  }
}

function MaruSearchOverlay({ map, maps, workplace }) {
  const anchorRef = useRef(null);
  useEffect(() => {
    if (!map || !maps || !workplace) return;
    const position = new maps.LatLng(...workplace);
    const updatePosition = () => {
      const anchor = anchorRef.current;
      if (!anchor) return;
      const point = map.getProjection().containerPointFromCoords(position);
      anchor.style.left = point.x + "px";
      anchor.style.top = point.y + "px";
    };
    updatePosition();
    maps.event.addListener(map, "bounds_changed", updatePosition);
    return () => maps.event.removeListener(map, "bounds_changed", updatePosition);
  }, [map, maps, workplace]);
  const sweepRef = useRef(null);

  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const sweep = sweepRef.current.animate(
      [{ transform: "rotate(0deg)" }, { transform: "rotate(360deg)" }],
      { duration: 3200, iterations: Infinity },
    );
    return () => sweep.cancel();
  }, []);

  return <div aria-hidden="true" data-maru-search-overlay style={{
    position: "absolute", inset: 0, zIndex: 610, display: "grid", placeItems: "center", pointerEvents: "none",
  }}>
    <div ref={anchorRef} style={{
      position: "absolute", left: "50%", top: "50%", translate: "-50% -50%",
      width: "min(43%, 14rem)", aspectRatio: "1",
      border: "2px dashed var(--maru-green)", borderRadius: "50%", background: "rgb(95 93 90 / 0.10)",
    }}>
      <div ref={sweepRef} style={{ position: "absolute", inset: 0 }}>
        <FiSearch style={{
          position: "absolute", top: 0, left: "50%", translate: "-50% -50%", padding: "0.45rem",
          width: "2rem", height: "2rem", boxSizing: "content-box", borderRadius: "50%",
          background: "var(--maru-green)", color: "white", boxShadow: "0 3px 10px #2f2e2b40",
        }} />
      </div>
    </div>
    <img src={maruImage} alt="" style={{
      position: "absolute", bottom: "1.4rem", left: "0.8rem",
      width: "clamp(3.75rem, 14%, 8rem)", filter: "drop-shadow(0 4px 6px #2f2e2b45)",
    }} />
  </div>;
}

function MaruMap({ answers, rows, selected, focusNeighborhood, onSelect, onAnswer, showConditions,
  centumOnly, showCandidateCount, analyzing, facilityPreferences, facilityProgress, nightWalkChecks, preview = false, notice = null }) {
  const mapElement = useRef(null);
  const resources = useRef(null);
  const actions = useRef({ onSelect, onAnswer });
  const previousView = useRef(null);
  const refit = useRef(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");
  const [facilityFilter, setFacilityFilter] = useState(null);
  const [city, range, mode, , type, building] = answers;
  const done = answers.length === totalSteps;
  const facilityScope = focusNeighborhood ? selected : null;
  const filterKey = facilityFilter?.scope === facilityScope ? facilityFilter.key : null;
  const facilityCriterion = facilityPreferences.length && (!centumOnly || analyzing || focusNeighborhood)
    ? (facilityPreferences.includes(filterKey) || (facilityScope && filterKey === "all")
      ? filterKey : facilityScope ? "all" : facilityPreferences[0])
    : null;
  const facilities = useMemo(() => {
    const byPosition = new Map();
    if (!facilityCriterion || !done) return byPosition;
    const entries = analyzing
      ? facilityProgress.map(({ facility, neighborhood }) => ({ ...facility, neighborhood }))
      : rows.filter(row => !focusNeighborhood || row.name === selected)
        .flatMap(row => (row.facilities ?? []).map(facility => ({ ...facility, neighborhood: row.name })));
    for (const facility of entries) {
      if ((!analyzing && facilityCriterion !== "all" && facility.preference !== facilityCriterion)
        || !Number.isFinite(facility.latitude) || !Number.isFinite(facility.longitude)) continue;
      const key = facility.latitude + "," + facility.longitude;
      if (!byPosition.has(key)) byPosition.set(key, []);
      byPosition.get(key).push(facility);
    }
    return byPosition;
  }, [analyzing, done, facilityCriterion, facilityProgress, focusNeighborhood, rows, selected]);

  useEffect(() => {
    actions.current = { onSelect, onAnswer };
  }, [onSelect, onAnswer]);

  useEffect(() => {
    const container = mapElement.current;
    let active = true;
    let resizeObserver;
    let frame;
    loadKakaoMaps().then(({ maps }) => {
      if (!active || !container) return;
      const map = new maps.Map(container, { center: new maps.LatLng(36.4, 127.8), level: 13 });
      map.addControl(new maps.ZoomControl(), maps.ControlPosition.TOPRIGHT);
      const popup = new maps.InfoWindow({ removable: true, zIndex: 5 });
      const current = { maps, map, popup, overlays: [], facilityMarkers: new Map(), markers: [] };
      current.positionCards = () => positionPriceCards(map, container, current.markers);
      resources.current = current;
      previousView.current = null;
      maps.event.addListener(map, "idle", current.positionCards);

      resizeObserver = new ResizeObserver(() => {
        cancelAnimationFrame(frame);
        frame = requestAnimationFrame(() => {
          if (!active || !container.clientWidth || !container.clientHeight) return;
          map.relayout();
          refit.current?.();
          current.positionCards();
        });
      });
      resizeObserver.observe(container);
      setReady(true);
    }).catch(loadError => {
      if (active) setError(loadError.message || "카카오 지도를 불러오지 못했어요.");
    });

    return () => {
      active = false;
      cancelAnimationFrame(frame);
      resizeObserver?.disconnect();
      refit.current = null;
      const current = resources.current;
      resources.current = null;
      if (!current) return;
      current.maps.event.removeListener(current.map, "idle", current.positionCards);
      current.overlays.forEach(overlay => overlay.setMap(null));
      current.facilityMarkers.forEach(({ overlay }) => overlay.setMap(null));
      current.popup.close();
      container.replaceChildren();
    };
  }, []);

  useEffect(() => {
    if (!ready || !resources.current) return;
    const current = resources.current;
    const { maps, map } = current;
    current.overlays.forEach(overlay => overlay.setMap(null));
    current.overlays = [];
    current.markers = [];
    const addPin = (at, content, title, onClick, active = false) => {
      const root = document.createElement(onClick ? "button" : "div");
      root.className = "maru-map-anchor";
      root.title = title;
      if (onClick) {
        root.type = "button";
        root.setAttribute("aria-label", title + (content.classList.contains("maru-pin") ? " 동네 지도에서 열기" : " 선택"));
        root.addEventListener("click", onClick);
      }
      root.append(content);
      const position = new maps.LatLng(...at);
      const priceCard = content.classList.contains("maru-pin");
      const overlay = new maps.CustomOverlay({
        map, position, content: root, clickable: Boolean(onClick),
        yAnchor: priceCard ? 1 : 0.5, zIndex: active ? 3 : 1,
      });
      current.overlays.push(overlay);
      if (priceCard) current.markers.push({ anchor: root, position });
    };
    let circle;
    if (!city) {
      for (const option of centumOnly ? [{ name: city.workplaceName ?? centumWorkplace.name, work: city.work }] : cities) {
        addPin(option.work, mapLabel(option.name, "maru-marker"), option.name, () => actions.current.onAnswer(option.name));
      }
    } else {
      const workplaceName = centumOnly ? city.workplaceName ?? centumWorkplace.name : "예시 근무지";
      if (!focusNeighborhood) addPin(city.work, mapLabel(workplaceName, "maru-marker work"), workplaceName);
      if (range?.unit === "km") {
        circle = new maps.Circle({
          map, center: new maps.LatLng(...city.work), radius: range.value * 1000,
          strokeColor: "#5b5a57", strokeWeight: done ? 1 : 2, strokeStyle: "shortdash",
          fillColor: "#5b5a57", fillOpacity: done ? 0.025 : 0.14,
        });
        current.overlays.push(circle);
      }
      for (const row of range || preview ? rows : []) {
        if (focusNeighborhood && row.name !== selected) continue;
        const nightLines = nightWalkMapLines(row, nightWalkChecks);
        const previewPin = preview || !mode;
        const centerPin = centumOnly && focusNeighborhood;
        if (previewPin || centerPin) {
          const label = centerPin ? row.name + " 중심점" : row.name;
          if (nightLines.length) {
            const pin = mapLabel("", "maru-pin");
            pin.append(mapLabel(label, "maru-pin-name"),
              ...nightLines.map(line => mapLabel(line, "maru-pin-night")));
            addPin(row.at, pin, label);
          } else {
            addPin(row.at, mapLabel(label, centerPin ? "maru-marker maru-focus-marker" : "maru-marker"), label);
          }
          continue;
        }
        const active = row.name === selected;
        const failed = row.status === "NOT_MATCHED" || row.failures.length > 0;
        const pin = document.createElement("span");
        pin.className = "maru-pin" + (active ? " chosen" : "") + (failed ? " excluded" : "");
        const metrics = document.createElement("span");
        metrics.className = "maru-map-metrics";
        if (type && !row.status) metrics.append(mapLabel(pyeong(row.area), "maru-pin-size"));
        const price = row.status ? serverPriceLabel(row, type) : type && priceText(type, row.price);
        metrics.append(mapLabel(type ? price : commuteTimeLabel(row), "maru-pin-price"));
        const status = rankLabel(row) || commuteStatusLabels[row.status]
          || (failed ? "조건 미충족" : "통근 " + row.commuteRank + "위");
        pin.append(mapLabel(row.name, "maru-pin-name"), metrics,
          mapLabel(type && !row.status ? status + " · " + row.building : status, "maru-pin-status"),
          ...nightLines.map(line => mapLabel(line, "maru-pin-night")));
        addPin(row.at, pin, row.name, done ? () => actions.current.onSelect(row.name) : null, active);
      }
    }

    const fitView = () => {
      if (!city) {
        map.setBounds(new maps.LatLngBounds(new maps.LatLng(33.08, 125.94), new maps.LatLng(38.62, 131.95)), 24);
        return;
      }

      const workplace = new maps.LatLng(...city.work);
      if ((!range && !preview) || (analyzing && !facilities.size)) {
        map.setCenter(workplace);
        map.setLevel(analyzing ? 6 : 8);
        return;
      }
      const focused = focusNeighborhood && rows.find(row => row.name === selected);
      const points = (focused ? [focused.at] : [city.work, ...rows.map(row => row.at)])
        .map(at => new maps.LatLng(...at));
      for (const [facility] of facilities.values()) {
        points.push(new maps.LatLng(facility.latitude, facility.longitude));
      }
      if (circle && !done) {
        const circleBounds = circle.getBounds();
        points.push(circleBounds.getSouthWest(), circleBounds.getNorthEast());
      }
      if (analyzing && points.every(point => map.getBounds().contain(point))) return;
      if (points.every(point => point.equals(points[0]))) {
        map.setCenter(points[0]);
        map.setLevel(focused ? 3 : 6);
        return;
      }

      const bounds = new maps.LatLngBounds();
      points.forEach(point => bounds.extend(point));
      const side = Math.min(72, Math.round(mapElement.current.clientWidth * 0.12));
      const top = Math.min(86, Math.round(mapElement.current.clientHeight * 0.24));
      map.setBounds(bounds, top, side, 32, side);
      const closestLevel = focused ? 3 : 5;
      if (map.getLevel() < closestLevel) map.setLevel(closestLevel);
    };
    refit.current = fitView;
    const viewKey = JSON.stringify([city?.name, range, mode, rows.length, done, analyzing, preview,
      selected, focusNeighborhood, showConditions, facilityCriterion, analyzing ? facilities.size : null]);
    if (previousView.current !== viewKey) {
      previousView.current = viewKey;
      fitView();
    }
    const frame = requestAnimationFrame(current.positionCards);
    return () => cancelAnimationFrame(frame);
  }, [analyzing, answers, centumOnly, city, done, facilities, facilityCriterion, focusNeighborhood, mode, nightWalkChecks, preview, range, ready, rows, selected, showConditions, type]);

  useEffect(() => {
    if (!ready || !resources.current) return;
    const current = resources.current;
    const { maps, map, popup, facilityMarkers } = current;
    for (const [key, marker] of facilityMarkers) {
      if (!facilities.has(key)) {
        marker.overlay.setMap(null);
        facilityMarkers.delete(key);
        if (current.openFacility === key) {
          popup.close();
          current.openFacility = null;
        }
      }
    }
    for (const [key, matches] of facilities) {
      const [facility] = matches;
      const popupContent = document.createElement("div");
      popupContent.className = "maru-facility-popup";
      popupContent.append(mapLabel(facility.name, "maru-facility-name"));
      for (const match of matches) {
        const detail = document.createElement("p");
        const walkingLabel = match.walkingMinutes == null
          ? "위치 확인 · 도보시간 미확인"
          : "도보 " + match.walkingMinutes + "분";
        const scoreLabel = analyzing ? "시설 조회 중" : match.includedInScore ? "점수 반영" : "동네 중심점 참고";
        detail.textContent = criterionLabel(match.preference) + " · " + match.neighborhood + " 기준점"
          + (match.walkingMinutes == null ? " · " : "에서 ") + walkingLabel + " · " + scoreLabel;
        popupContent.append(detail);
      }
      const label = criterionLabel(facility.preference).split("·")[0];
      const existing = facilityMarkers.get(key);
      if (existing) {
        existing.button.textContent = label;
        existing.button.title = facility.name;
        existing.button.setAttribute("aria-label", facility.name + " 시설 정보");
        existing.content = popupContent;
        if (current.openFacility === key && popup.getMap()) popup.setContent(popupContent);
        continue;
      }
      const position = new maps.LatLng(facility.latitude, facility.longitude);
      const button = document.createElement("button");
      button.type = "button";
      button.className = "maru-facility-pin";
      button.style.setProperty("--facility-color", facilityColor(facility.preference));
      button.textContent = label;
      button.title = facility.name;
      button.setAttribute("aria-label", facility.name + " 시설 정보");
      const overlay = new maps.CustomOverlay({
        // 동네 시세 카드(zIndex 1~3)보다 위에 둬서 카드에 가려지지 않게 합니다.
        map, position, content: button, clickable: true, yAnchor: 0.5, zIndex: 6,
      });
      const marker = { overlay, button, content: popupContent };
      button.addEventListener("click", () => {
        current.openFacility = key;
        popup.setContent(marker.content);
        popup.setPosition(position);
        popup.open(map);
      });
      facilityMarkers.set(key, marker);
    }
  }, [analyzing, facilities, ready]);

  const filters = [city?.name ?? "대한민국", range && answerLabel(step.range, range), mode, type,
    building !== noPreference && building,
    range && showCandidateCount && "후보 " + rows.length + "곳"].filter(Boolean);

  const foundPreferences = new Set([...facilities.values()].flatMap(group => group.map(facility => facility.preference)));
  const facilitySource = foundPreferences.has("BUS_STOP")
    ? foundPreferences.size > 1 ? "국토부·부산시 / 카카오맵" : "국토부·부산시"
    : "장소 검색: 카카오맵";
  return <div className={"maru-map-wrap" + (facilities.size ? " maru-facility-view" : "")}>
    <div ref={mapElement} className="maru-map" aria-label="동네 탐색 지도" />
    {!ready && !error && <Skeleton variant="fill" className="sk-map" label="지도를 불러오고 있어요." />}
    <div className="maru-map-filters">
      {filters.map((filter, index) => <span key={index}>{filter}</span>)}
      {preview && <span>주변 동네 위치 · 통근 미확인</span>}
      {nightWalkChecks.length > 0 && <span>밤길 참고 · 동네 중심 반경 500m</span>}
      {analyzing && facilityCriterion && <div className="maru-facility-filters">
        <small role="status">{facilities.size ? "시설 " + facilities.size + "곳 확인 · " + facilitySource
          : "선호하신 생활시설의 위치를 확인하고 있어요."}</small>
      </div>}
      {done && !analyzing && rows.length > 0 && facilityCriterion && <div className="maru-facility-filters">
        <div role="group" aria-label="지도에 표시할 생활환경">
          {facilityScope && <button type="button" aria-pressed={facilityCriterion === "all"}
            onClick={() => setFacilityFilter({ scope: facilityScope, key: "all" })}>선택 시설 전체</button>}
          {facilityPreferences.map(key => <button key={key} type="button" aria-pressed={key === facilityCriterion}
            onClick={() => setFacilityFilter({ scope: facilityScope, key })}>
            <i className="maru-facility-dot" aria-hidden="true" style={{ "--facility-color": facilityColor(key) }} />
            {criterionLabel(key)}</button>)}
        </div>
        <small role="status">{facilities.size
          ? [facilityScope && facilityScope + " 주변", "시설 " + facilities.size + "곳", facilitySource].filter(Boolean).join(" · ")
          : (facilityScope ? facilityScope + " 주변에서 " : "") + "확인된 "
            + (facilityCriterion === "all" ? "생활환경" : criterionLabel(facilityCriterion)) + " 시설이 없어요."}</small>
      </div>}
    </div>
    {notice && <div className={"maru-map-notice" + (notice.tone ? " " + notice.tone : "")} role="status">
      <span>{notice.text}</span>
      {notice.action && <button type="button" onClick={notice.action.onClick}>{notice.action.label}</button>}
    </div>}
    {analyzing && !error && <MaruSearchOverlay map={ready ? resources.current?.map : null}
      maps={resources.current?.maps} workplace={city?.work} />}
    {error && <p className="maru-map-error" role="status">{error}</p>}
  </div>;
}

// 지도 시설 핀과 필터 버튼 점에 같은 색을 써서 범례 역할을 하게 합니다.
const facilityColors = {
  PARK: "#2f8a4e", CONVENIENCE_STORE: "#e07400", PHARMACY: "#d6336c", CLINIC: "#c92a2a",
  GROCERY_STORE: "#7048c8", HOUSEHOLD_GOODS_STORE: "#0b7285", LAUNDROMAT: "#1971c2", PC_BANG: "#6a3d9a", GYM: "#b35c00",
  CAFE: "#8a5a2b", RESTAURANT: "#e8590c", LIBRARY: "#4c5bd4", CULTURAL_FACILITY: "#9c36b5", STATION_ACCESS: "#1c7ed6", BUS_STOP: "#107b77",
};
const facilityColor = key => facilityColors[key] ?? "#51504d";

function CandidateList({ rows, mode, type, done, selected, onSelect, onEditRange, inConversation = false }) {
  const matched = rows.filter(row => row.failures.length === 0);
  const excluded = rows.filter(row => row.failures.length > 0);
  const list = (items, ineligible = false) => <ul className="maru-candidates" style={inConversation ? { gridTemplateColumns: "minmax(0, 1fr)" } : undefined}>
    {items.map(row => {
      const fields = <>
        <strong>{row.rank ? row.rank + "위 " : ""}{row.name}</strong>
        <span>편도 {row.commute}분 · 통근 {row.commuteRank}위</span>
        {type && <span>{row.building} · {pyeong(row.area)} · {priceText(type, row.price)}</span>}
        {ineligible && <span className="maru-reason">{row.failures.join(" · ")}</span>}
        {done && <span style={{
          justifySelf: "start", marginTop: 4, padding: "4px 7px",
          borderRadius: 5, background: "var(--maru-green)", color: "#fff", fontWeight: 700,
        }}>상세 보기</span>}
      </>;
      return <li key={row.name}>
        {done
          ? <button type="button" className={ineligible ? "excluded" : ""} aria-pressed={selected === row.name} onClick={() => onSelect(row.name)}>{fields}</button>
          : <div className={ineligible ? "excluded" : ""}>{fields}</div>}
      </li>;
    })}
  </ul>;

  return <section className="maru-results" aria-label="동네 후보 목록"
    style={inConversation ? { maxHeight: "none", overflow: "visible", padding: "10px 0 0" } : undefined}>
    <h2>{done ? "최종 동네 순위" : type ? "주거 조건 비교" : "통근 후보"}</h2>
    {done && rows.length > 0 && <p style={{
      margin: "7px 0", padding: "9px 10px", borderRadius: 8,
      border: "1px solid #bebcb9", background: "var(--maru-soft)", color: "var(--maru-ink)",
    }}>
      <strong style={{ display: "block", color: "var(--maru-green)" }}>동네 상세 보기</strong>
      동네를 고르면 시세와 통근 정보를 확인할 수 있어요.
    </p>}
    {!rows.length ? <><p>입력한 범위에서 조회할 동네를 찾지 못했어요.</p><button type="button" onClick={onEditRange}>통근 범위 수정</button></> : <>
      <p>{done || excluded.length
        ? "통근 후보 " + rows.length + "곳 중 " + matched.length + "곳 충족"
        : mode + " · 편도 시간순 · " + rows.length + "곳"} · 시연 데이터</p>
      {matched.length > 0 && list(matched)}
      {excluded.length > 0 && <><h3>조건 미충족 {excluded.length}곳</h3>{list(excluded, true)}</>}
    </>}
  </section>;
}

// 통근 1차 조회 결과를 지도와 대화에 짧게 알립니다. 충족 0곳이나 조회 실패는 바로 고칠 수 있게 버튼을 붙입니다.
function commuteStageNotice(active, result, range, onEditRange, onRetry) {
  if (!active || !range) return null;
  if (result.status === "loading") return { text: "통근 후보를 확인하고 있어요." };
  if (result.status === "busy" || result.status === "error") {
    return {
      tone: "warning",
      text: result.status === "busy" ? "요청이 많아 통근시간을 아직 확인하지 못했어요." : "통근시간을 불러오지 못했어요.",
      action: onRetry ? { label: "다시 조회", onClick: onRetry } : null,
    };
  }
  if (result.status !== "ready") return null;
  const matched = result.rows.filter(row => row.status === "MATCHED").length;
  const review = result.rows.filter(row => row.status === "NEEDS_REVIEW").length;
  const limit = range.unit === "km" ? "직선 " + range.value + "km" : "편도 " + range.value + "분";
  if (!matched && !review) {
    return { tone: "warning", text: limit + " 안에 들어오는 동네가 없어요.", action: { label: "통근 범위 수정", onClick: onEditRange } };
  }
  return {
    text: "후보 " + result.rows.length + "곳 중 " + matched + "곳이 " + limit + " 이내"
      + (review ? " · " + review + "곳은 통근시간 확인 필요" : ""),
    action: !matched && onRetry ? { label: "다시 조회", onClick: onRetry } : null,
    tone: !matched ? "warning" : undefined,
  };
}

function Facts({ items }) {
  return <dl className="maru-facts">{items.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>;
}

function Market({ row, answers }) {
  const [area, setArea] = useState(row.area);
  const type = answers[step.lease];
  const sample = marketSample(row, area, type);
  const variation = row.name.codePointAt(0) % 3;
  const prices = [0.89 + variation * 0.015, 0.95, 0.93 + variation * 0.015, 1.01, 0.97, 1]
    .map(factor => Math.round(sample.price * factor));
  const max = Math.max(...prices);
  const facts = [["내 " + type + " 예산", money(answers[step.budget])],
    ["예산 비교", sample.price > answers[step.budget] ? "한도 초과" : "한도 이내"]];
  if (type === "월세") facts.push(["보증금 예시", money(row.rentDeposit)], ["내 보증금 한도", money(answers[step.deposit])]);
  facts.push(["선호 방 구조", answers[step.room]], ["관리비·입주 가능일", "매물에서 확인"]);

  return <>
    <div className="maru-market">
      <small>시연 데이터 · {areaText(area)}</small>
      <h3>{priceText(type, sample.price)}</h3>
      <p>시연 6개월 가격 추이</p>
      <div className="maru-chart" role="img" aria-label={prices.map((price, index) => (index === 5 ? "기준" : (5 - index) + "개월 전") + " " + money(price)).join(", ")}>
        {prices.map((price, index) => <div key={index} title={money(price)}>
          <div><span style={{ height: price / max * 100 + "%" }} /></div><small>{index === 5 ? "기준" : "-" + (5 - index) + "개월"}</small>
        </div>)}
      </div>
    </div>
    <h3>전용면적별 가격 예시</h3>
    <div className="maru-sizes">{row.areas.map(size => <button key={size} type="button" aria-pressed={area === size} onClick={() => setArea(size)}>
      <span>{areaText(size)}</span><strong>{priceText(type, marketSample(row, size, type).price)}</strong>
    </button>)}</div>
    <Facts items={facts} />
  </>;
}

function Detail({ row, rows, answers, onSelect, focus, onZoom, onFindListings, onSave, referencePreferences, showQuietReference, nightWalkChecks }) {
  const marketTab = "시세·면적";
  const [tab, setTab] = useState(marketTab);
  const facts = row.status ? null : [["종합 점수", row.score + "점"], [answers[step.mode] + " 편도 예시", row.commute + "분 · 직선 " + row.km.toFixed(1) + "km"],
    ["환경 선호 반영", Math.round(row.environmentScore) + "점"]];

  if (row.status) {
    const commuteChecks = row.conditionChecks.filter(check => ["COMMUTE_TIME", "COMMUTE_DISTANCE", "BUS_ROUTE"].includes(check.key));
    const monthlyCost = row.conditionChecks.find(check => check.key === "MONTHLY_COST");
    return <section className="maru-detail maru-result-detail" aria-label="동네 상세" id="maru-result-detail">
      <header className="maru-detail-head">
        <div><small>{rankLabel(row) || "선택한 동네"}</small><h2>{row.name}</h2></div>
        <div className="maru-actions">
          <button type="button" onClick={onZoom}>{focus ? "후보 전체 보기" : "이 동네 확대"}</button>
          {onSave && <button type="button" className="maru-primary" onClick={onSave}>이 동네 추천 매물 보기</button>}
          {onFindListings && !onSave && row.status !== "NOT_MATCHED" && <button type="button" className="maru-primary"
            onClick={() => onFindListings(row)}>매물 찾기</button>}
        </div>
      </header>
      <div className="maru-detail-body">
        <h3>생활환경 점수 근거</h3>
        <ScoreReasons row={row} />
        <div className="maru-detail-facts">
          <section aria-label="통근 근거"><h3>통근 {requirementStatusLabels[row.status]}</h3>
            {commuteChecks.length > 0
              ? commuteChecks.map(check => <p key={check.key}>{check.explanation}</p>)
              : <p>{commuteTimeLabel(row)}</p>}
            {row.transfers != null && <p>환승 {row.transfers}회</p>}
          </section>
          <ServerMarket row={row} answers={answers} />
        </div>
        {monthlyCost && <p className="maru-detail-note">{monthlyCost.explanation}</p>}
        <CityEnvironmentReferences row={row} showQuietReference={showQuietReference} preferences={referencePreferences} nightWalkChecks={nightWalkChecks} />
      </div>
    </section>;
  }

  return <section className="maru-detail" aria-label="동네 상세">
    <div className="maru-detail-head"><div><h2>{row.name}</h2><p>{[answers[step.city].name, row.building, answers[step.lease]].filter(Boolean).join(" · ")}</p></div>
      <div className="maru-actions"><button type="button" onClick={onZoom}>{focus ? "후보 전체 보기" : "이 동네 확대"}</button><button type="button" onClick={() => onSelect(null)}>닫기</button></div>
    </div>
    <div className="maru-actions maru-detail-ranks">{rows.map(candidate => <button type="button" key={candidate.name} aria-pressed={candidate === row}
      onClick={() => onSelect(candidate.name)}>{[rankLabel(candidate), candidate.name].filter(Boolean).join(" ")}</button>)}</div>
    <nav className="maru-tabs" aria-label="동네 분석 메뉴">{["통근·생활", marketTab].map(name => <button type="button" key={name}
      aria-pressed={tab === name} onClick={() => setTab(name)}>{name}</button>)}</nav>
    {row.failures.length > 0 && <p className="maru-reason">{row.failures.join(" · ")}</p>}
    {tab === marketTab && <Market row={row} answers={answers} />}
    {tab === "통근·생활" && <>
      <Facts items={facts} />
      <div className="maru-meters">{row.environment.map((value, index) => <label key={envNames[index]}>{envNames[index]}<meter min={0} max={100} value={value} /><span>{value}</span></label>)}</div>
      <p>환경 60% · 통근 25% · 예산 15% · 시연 데이터</p>
      <a href="https://apply.lh.or.kr/" target="_blank" rel="noreferrer">LH청약플러스에서 공고 보기</a>
    </>}
    {onFindListings && row.status !== "NOT_MATCHED" &&
      <button type="button" className="maru-primary" onClick={() => onFindListings(row)}>매물 찾기</button>}
  </section>;
}

function DemoRecommendationReason({ winner, answers }) {
  if (!winner) {
    return <div className="maru-question" aria-live="polite">
      <small>마루의 분석</small>
      <h2>조건을 조금 바꿔볼까요?</h2>
      <p>모든 조건을 충족한 동네가 없어요. 후보 목록에서 조건을 확인해 주세요.</p>
    </div>;
  }

  const type = answers[step.lease];
  const remainingBudget = answers[step.budget] - winner.price;
  const environment = answerLabel(step.environment, answers[step.environment]);
  const result = "입력한 통근·예산·생활환경 조건으로 계산했을 때 이 동네가 1위예요. 이곳으로 이사하는 사례를 이어서 볼게요.";
  const commute = "편도 " + winner.commute + "분" + (answers[step.range].unit === "km" ? " · 직선 " + winner.km.toFixed(1) + "km" : "");
  const budget = priceText(type, winner.price) + (remainingBudget > 0 ? " · 한도보다 " + money(remainingBudget) + " 낮음" : " · 한도 이내");

  return <div className="maru-question" aria-live="polite">
    <small>마루의 분석 · 종합 {winner.score}점</small>
    <h2>{winner.name}이 1위인 이유</h2>
    <p>{result}</p>
    <Facts items={[
      ["통근", commute],
      ["시연 가격", budget],
      ["환경 선호 · " + environment, Math.round(winner.environmentScore) + "점"],
    ]} />
  </div>;
}

const centumWorkplace = {
  name: "센텀시티역",
  latitude: 35.16892,
  longitude: 129.131764,
};
const centumCity = {
  ...cities.find(city => city.name === "부산"),
  work: [centumWorkplace.latitude, centumWorkplace.longitude],
};
async function searchWorkplaces(query) {
  const { maps } = await loadKakaoMaps();
  const search = (client, method) => new Promise((resolve, reject) => {
    client[method](query, (rows, status) => {
      if (status === maps.services.Status.OK) resolve(rows);
      else if (status === maps.services.Status.ZERO_RESULT) resolve([]);
      else reject(new Error("근무지 검색에 실패했어요."));
    });
  });
  const addresses = (await search(new maps.services.Geocoder(), "addressSearch"))
    .filter(row => row.address_type === "ROAD_ADDR" || row.address_type === "REGION_ADDR");
  const rows = addresses.length ? addresses : await search(new maps.services.Places(), "keywordSearch");
  const normalizeName = (value) => value.normalize("NFKC").replace(/\s+/g, "").toLowerCase();
  const queryName = normalizeName(query);
  const unique = new Map();
  for (const row of rows) {
    const latitude = Number(row.y);
    const longitude = Number(row.x);
    const address = row.road_address_name || row.road_address?.address_name || row.address_name;
    if (!row.x || !row.y || !Number.isFinite(latitude) || !Number.isFinite(longitude) || !address) continue;
    const label = row.place_name && row.place_name !== address ? row.place_name + " · " + address : address;
    const cityName = (row.address?.region_1depth_name || address.split(" ")[0]);
    const placeName = normalizeName(row.place_name ?? "");
    const key = JSON.stringify([placeName, address]);
    if (unique.has(key)) continue;
    unique.set(key, { placeName, option: { label, city: { name: cityName, work: [latitude, longitude], workplaceName: label.slice(0, 100), searchAreaCode: "ALL" } } });
  }
  const candidates = [...unique.values()];
  // Keep similarly named facilities out of exact-name results, while retaining separate addresses.
  const exactMatches = queryName ? candidates.filter(({ placeName }) => placeName === queryName) : [];
  return (exactMatches.length ? exactMatches : candidates).slice(0, 5).map(({ option }) => option);
}

// 통근 조회 전 미리보기 위치는 백엔드 추천 후보 목록(CentumCandidateCatalog)에서 받아 실제 결과와 같은 좌표를 씁니다.
let candidateLocationsRequest = null;
function loadCandidateLocations() {
  candidateLocationsRequest ??= fetch("/api/recommendations/neighborhoods/candidates", { headers: { Accept: "application/json" } })
    .then(response => {
      if (!response.ok) throw new Error("후보 위치 요청 실패");
      return response.json();
    })
    .then(payload => (Array.isArray(payload?.neighborhoods) ? payload.neighborhoods : [])
      .filter(item => typeof item?.name === "string" && Number.isFinite(item.latitude) && Number.isFinite(item.longitude))
      .map(item => ({ regionCode: item.regionCode, name: item.name, at: [item.latitude, item.longitude] })))
    .catch(error => {
      candidateLocationsRequest = null;
      throw error;
    });
  return candidateLocationsRequest;
}

function useCandidateLocations(enabled) {
  const [locations, setLocations] = useState(emptyCandidatesList);
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    loadCandidateLocations().then(rows => { if (active) setLocations(rows); }).catch(() => {});
    return () => { active = false; };
  }, [enabled]);
  return locations;
}
const emptyCandidatesList = [];
const emptyCandidates = [];
const commuteStatusLabels = {
  MATCHED: "통근 조건 충족",
  NEEDS_REVIEW: "확인 필요",
  NOT_MATCHED: "조건 미충족",
};

const buildingTypes = {
  "아파트": "APARTMENT", "빌라": "ROW_OR_MULTI_UNIT", "오피스텔": "OFFICETEL", "단독·다가구": "DETACHED_OR_MULTI_HOUSEHOLD",
};
const roomTypes = { "원룸": "ONE_ROOM", "1.5룸": "ONE_AND_HALF_ROOM", "투룸": "TWO_ROOM" };

const preferencesByKey = {
  STATION_ACCESS: ["지하철역", /역세권|지하철역|지하철/],
  BUS_STOP: ["버스정류장", /버스정류장|버스 정류장/],
  CONVENIENCE_STORE: ["편의점", /편의점/],
  HOUSEHOLD_GOODS_STORE: ["생활용품점", /생활용품|다이소/],
  GROCERY_STORE: ["마트·슈퍼", /마트|슈퍼/],
  LAUNDROMAT: ["코인세탁소", /세탁소|빨래방/],
  PC_BANG: ["PC방", /PC\s?방|피씨방|피시방/i],
  CLINIC: ["병원·의원", /병원|의원/],
  PHARMACY: ["약국", /약국/],
  PARK: ["공원·산책로", /공원|산책로?|러닝(?:\s*코스)?|달리기/],
  GYM: ["헬스장", /헬스|체육관/],
  AWAY_FROM_MAJOR_ROADS: ["큰길에서 조금 떨어진 곳", /큰길|대로변|주요 도로/],
  QUIET_AT_NIGHT: ["늦은 밤에도 조용한 곳", /조용|소음|한적/],
  GREEN_SURROUNDINGS: ["초록이 많은 곳", /초록|녹지|숲/],
  NIGHT_WALK: ["밤에 걷기 편한 곳", /야간 보행|밤에 걷|밤길|보안등|CCTV/i],
  AIR_QUALITY: ["대기질", /대기질|미세먼지|공기/],
  LIBRARY: ["도서관", /도서관/],
  CULTURAL_FACILITY: ["문화시설", /문화시설|영화관|공연장/],
  CAFE: ["카페", /카페|커피숍/],
  RESTAURANT: ["음식점", /음식점|식당/],
};

const maxPreferenceGroups = 3;
const maxPreferenceItems = 10;
const maxPriorityItems = 3;
const preferenceGroups = [
  { id: "transport", label: "이동이 편한 동네", title: "어떤 대중교통 시설이 가까우면 좋겠어요?",
    keys: ["STATION_ACCESS", "BUS_STOP"] },
  { id: "daily", label: "일상이 편한 동네", title: "집 근처에서 어떤 곳을 자주 이용하세요?",
    keys: ["CONVENIENCE_STORE", "HOUSEHOLD_GOODS_STORE", "GROCERY_STORE", "LAUNDROMAT", "PC_BANG"] },
  { id: "health", label: "병원·약국이 가까운 동네", title: "가까이 있으면 좋은 의료시설을 골라주세요.",
    keys: ["CLINIC", "PHARMACY"] },
  { id: "leisure", label: "산책·운동·여가를 즐기기 좋은 동네", title: "집 근처에서 어떤 여가를 즐기고 싶으세요?",
    keys: ["PARK", "GYM", "LIBRARY", "CULTURAL_FACILITY"] },
  { id: "comfort", label: "조용하고 쾌적한 동네", title: "동네에서 지낼 때 어떤 환경이 중요하세요?",
    keys: ["AWAY_FROM_MAJOR_ROADS", "QUIET_AT_NIGHT", "GREEN_SURROUNDINGS"] },
  { id: "dining", label: "카페·외식이 편한 동네", title: "집 근처에서 어떤 곳을 이용하고 싶으세요?",
    keys: ["CAFE", "RESTAURANT"] },
];

// Normalize older saved selections without giving park access a second weight.
function mergeParkCards(cards) {
  const hasPark = cards.some(card => card.id === "PARK");
  return cards.filter(card => card.id !== "RUNNING_ROUTE" || !hasPark)
    .map(card => card.id === "RUNNING_ROUTE"
      ? { ...card, id: "PARK", label: "공원·산책로" }
      : card.id === "PARK" ? { ...card, label: "공원·산책로" } : card);
}

function groupsForPreferences(keys) {
  return preferenceGroups.filter(group => group.keys.some(key => keys.includes(key))).map(group => group.id);
}

const unmeasuredPreferences = new Set([
  "RUNNING_ROUTE", "AWAY_FROM_MAJOR_ROADS", "QUIET_AT_NIGHT", "GREEN_SURROUNDINGS", "NIGHT_WALK", "AIR_QUALITY",
]);

const areaScorePreferences = new Set(["AWAY_FROM_MAJOR_ROADS", "GREEN_SURROUNDINGS"]);
const referenceOnlyGroups = preferenceGroups.filter(group =>
  group.keys.every(key => unmeasuredPreferences.has(key) && !areaScorePreferences.has(key)));

function measuredPreference(card) {
  if (!card.custom) return unmeasuredPreferences.has(card.id) ? null : card.id;
  const label = card.label.replace(/^(?:가까운|근처의)\s+/, "");
  return Object.entries(preferencesByKey).find(([key, [name, alias]]) =>
    !unmeasuredPreferences.has(key) && (label === name || label.match(alias)?.[0] === label))?.[0] ?? null;
}

function rankingPreference(card) {
  if (!card.custom) return areaScorePreferences.has(card.id) ? card.id : measuredPreference(card);
  const label = card.label.trim().replace(/\s+/g, " ");
  return [...areaScorePreferences].find(key => {
    const [name, alias] = preferencesByKey[key];
    return label === name || label.match(alias)?.[0] === label;
  }) ?? measuredPreference(card);
}

const criterionLabel = key => preferencesByKey[key]?.[0]
  ?? ({ COMMUTE_TIME: "통근 시간", MONTHLY_COST: "월세·관리비 합계" })[key] ?? key;
const rankLabel = row => row.rank ? row.rank + "위" : row.referenceRank ? "참고 " + row.referenceRank + "위" : "";
const commuteTimeLabel = row => {
  if (row.commute != null) return "편도 " + row.commute + "분";
  if (row.commuteLookupStatus === "QUOTA_EXCEEDED") return "통근 조회 한도 초과";
  if (row.commuteLookupStatus === "NO_ROUTE") return "선택한 교통수단 경로 없음";
  return "통근시간 미확인";
};
const supportedRoom = room => room === noPreference || Boolean(roomTypes[room]);
const supportedPreferences = preferences => Array.isArray(preferences) && preferences.every(key => Object.hasOwn(preferencesByKey, key));
const toWon = manwon => Math.round(manwon * 10_000);
const resultMoney = new Intl.NumberFormat("ko-KR");

function parseMonthlyCostLimit(value) {
  const text = value.trim();
  const won = text.match(/^(?:월\s*)?(\d+|\d{1,3}(?:,\d{3})+)\s*원(?:\s*(?:까지|이내|이하))?[.!]?$/);
  const manwon = text.match(/^(?:월\s*)?(\d+(?:\.\d{1,4})?)\s*(?:만\s*원?)?(?:\s*(?:까지|이내|이하))?[.!]?$/);
  const amount = won ? Number(won[1].replaceAll(",", "")) : manwon ? toWon(Number(manwon[1])) : null;
  return Number.isSafeInteger(amount) ? amount : null;
}

function displayAnswer(index, answer) {
  if (index === monthlyCostStep) return answer == null ? "미입력" : resultMoney.format(answer) + "원";
  if (index === step.environment && supportedPreferences(answer)) {
    return answer.length ? answer.map(criterionLabel).join(" · ") : "골고루";
  }
  return answerLabel(index, answer);
}

// 화면에서 입력하는 월세와 보증금(만 원)을 API의 원 단위로 변환합니다.
function finalConditions(answers, rankedPreferences, preferenceDetails, monthlyCostLimitWon) {
  const [, , , , lease, building, room, budget, deposit, preferences] = answers;
  if (!supportedRoom(room) || !supportedPreferences(preferences)) return null;
  const monthly = lease === "월세";
  const housing = {
    leaseType: monthly ? "MONTHLY" : "JEONSE",
    buildingType: buildingTypes[building],
    roomType: roomTypes[room],
    maxDepositWon: toWon(monthly ? deposit : budget),
    ...(monthly ? { maxMonthlyRentWon: toWon(budget) } : {}),
    ...(Number.isSafeInteger(monthlyCostLimitWon) && monthlyCostLimitWon >= 0
      ? { maxMonthlyCostWon: monthlyCostLimitWon } : {}),
  };
  const selectedPreferences = new Set(preferences);
  const detailsById = new Map(preferenceDetails.map(detail => [detail.id, detail]));
  const preferenceContexts = {};
  const orderedKeys = [];
  for (const card of rankedPreferences) {
    const context = !card.custom && (preferenceContextCode(card.id, detailsById.get(card.id)?.contextAnswer)
      ?? preferenceContextCode(card.id, card.detail));
    if (context) preferenceContexts[card.id] = context;
    if (card.id === "QUIET_AT_NIGHT") {
      selectedPreferences.add(card.id);
      continue;
    }
    if (context) selectedPreferences.add(card.id);
    const key = context ? card.id : rankingPreference(card);
    if (key) {
      selectedPreferences.add(key);
      if (card.ranked !== false) orderedKeys.push(key);
    }
  }
  const busCard = rankedPreferences.find(card => measuredPreference(card) === "BUS_STOP");
  const busRouteNumber = busCard
    ? parseBusRouteNumber(detailsById.get(busCard.id)?.contextAnswer) ?? parseBusRouteNumber(busCard.detail)
    : null;
  const measureById = new Map(rankedPreferences.map(card => [card.id, measuredPreference(card)]));
  const maxWalkMinutes = {};
  for (const { id, maxWalkMinutes: minutes } of preferenceDetails) {
    const key = measureById.get(id) ?? (preferences.includes(id) && !unmeasuredPreferences.has(id) ? id : null);
    if (key && selectedPreferences.has(key) && Number.isInteger(minutes) && minutes > 0 && minutes <= 999) {
      maxWalkMinutes[key] = Math.min(maxWalkMinutes[key] ?? minutes, minutes);
    }
  }
  return {
    housing,
    preferences: [...selectedPreferences],
    preferenceOrder: [...new Set(orderedKeys)],
    maxWalkMinutes,
    preferenceContexts,
    ...(busRouteNumber && { busRouteNumber }),
  };
}

// 동네 거래가 부족할 때 같은 시·군·구 전체 중앙값(참고값)을 보여 준다. 예산 판단에는 쓰지 않는다.
function districtPriceLabel(row, type) {
  const district = row.housing?.districtReference;
  const amount = type === "월세" ? district?.medianMonthlyRentWon : district?.medianDepositWon;
  return amount == null ? null : district.districtName + " 참고 " + resultMoney.format(amount) + "원";
}

function serverPriceLabel(row, type) {
  const amount = type === "월세" ? row.housing?.medianMonthlyRentWon : row.housing?.medianDepositWon;
  if (amount == null) {
    return districtPriceLabel(row, type)
      ?? (row.housing?.transactionCount > 0 ? "시세 자료 부족" : row.housing ? "최근 거래 없음" : "시세 미확인");
  }
  const basis = row.housing?.source === "DEMO" ? "예시" : "중앙값";
  return [type, basis, resultMoney.format(amount) + "원"].join(" ");
}

function isDemoCandidate(row) {
  return row.source === "DEMO" || row.housing?.source === "DEMO";
}

function rankingResult(request, payload, graph) {
  const rows = payload.candidates.map(candidate => ({
    regionCode: candidate.regionCode,
    name: candidate.name,
    at: [candidate.latitude, candidate.longitude],
    status: candidate.status,
    rank: candidate.rank,
    totalScore: candidate.totalScore,
    referenceRank: candidate.referenceRank,
    referenceScore: candidate.referenceScore,
    commute: candidate.commute?.minutes ?? null,
    distance: candidate.commute?.straightLineDistanceMeters,
    transfers: candidate.commute?.transfers,
    source: candidate.commute?.source,
    commuteLookupStatus: candidate.commute?.lookupStatus,
    housing: candidate.housing,
    majorRoadProximity: candidate.majorRoadProximity,
    nightWalk: candidate.nightWalk ?? null,
    conditionChecks: candidate.conditionChecks,
    scoreReasons: candidate.scoreReasons ?? [],
    walkingEvidence: payload.walkingEvidenceByRegion?.[candidate.regionCode] ?? {},
    facilities: Array.isArray(candidate.facilities) ? candidate.facilities : [],
    failures: candidate.conditionChecks
      .filter(check => check.status === "NOT_MATCHED")
      .map(check => check.explanation),
    reviews: candidate.conditionChecks
      .filter(check => check.status === "NEEDS_REVIEW")
      .map(check => check.explanation),
  }));
  return {
    request, status: "ready", rows,
    excludedConfirmed: payload.excludedConfirmedCriteria ?? [],
    excludedReference: payload.excludedReferenceCriteria ?? [],
    graphExplanation: graph?.explanation,
    walkLimits: graph?.walk_limits,
  };
}

const maruRankingPath = "/api/my/maru/ranking";

async function submitMaruRanking(path, body, token, signal) {
  const response = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + token },
    body: JSON.stringify(body),
    signal,
  });
  if (!response.ok) throw new Error("마루 순위 분석 요청 실패");
  const payload = await response.json();
  if (payload.status === "question" && payload.run_id && Array.isArray(payload.question?.choices)) return payload;
  if (payload.status === "ready" && payload.ranking?.stage === "FINAL"
      && Array.isArray(payload.ranking.candidates)) return payload;
  throw new Error("마루 순위 분석 응답 형식 오류");
}

// 통근 조건이 같으면 후속 질문 중에는 1차 후보 요청을 유지합니다.
function useNeighborhoodCandidates(enabled, city, range, mode, final, workflowId) {
  const { unit, value } = range ?? {};
  const transportMode = transportModes[mode];
  const commute = useMemo(() => {
    if (!enabled || !city?.work || (!city.searchAreaCode && city.name !== centumCity.name)
        || !transportMode || !Number.isFinite(value) || value <= 0) {
      return null;
    }
    return {
      workplaceName: city.workplaceName ?? centumWorkplace.name,
      workplaceLatitude: city.searchAreaCode ? city.work[0] : centumWorkplace.latitude,
      workplaceLongitude: city.searchAreaCode ? city.work[1] : centumWorkplace.longitude,
      ...(city.searchAreaCode && { searchAreaCode: city.searchAreaCode }),
      mode: transportMode,
      ...(unit === "km" ? { maxStraightLineDistanceMeters: Math.round(value * 1000) }
        : { maxCommuteMinutes: Math.ceil(value) }),
    };
  }, [enabled, city, transportMode, unit, value]);
  const [analysisId] = useState(() => globalThis.crypto?.randomUUID?.());
  const request = useMemo(() => {
    if (!commute || final === null) return null;
    return final ? { stage: "FINAL", commute, analysisId, ...final } : { stage: "COMMUTE", commute, analysisId };
  }, [analysisId, commute, final]);
  const [result, setResult] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const graphRequest = useRef(null);

  useEffect(() => {
    if (!request) return;
    const controller = new AbortController();
    const streaming = request.stage === "FINAL";
    const token = streaming ? getMaruAccessToken() : null;
    if (token) {
      graphRequest.current = controller;
      runJourneyEffect(controller.signal, () =>
        submitMaruRanking(maruRankingPath, { request, workflow_id: workflowId }, token, controller.signal)
      ).then(payload => {
        if (controller.signal.aborted) return;
        setResult(payload.status === "question"
          ? { request, status: "question", rows: emptyCandidates, pending: payload }
          : rankingResult(request, payload.ranking, payload));
      }).catch(() => {
        if (!controller.signal.aborted) setResult({ request, status: "error", rows: emptyCandidates });
      });
      return () => {
        controller.abort();
        graphRequest.current?.abort();
        graphRequest.current = null;
      };
    }
    fetch("/api/recommendations/neighborhoods" + (streaming ? "/stream" : ""), {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: streaming ? "text/event-stream" : "application/json" },
      body: JSON.stringify(request),
      signal: controller.signal,
    }).then(async response => {
      if ([429, 503].includes(response.status)) {
        if (!controller.signal.aborted) setResult({ request, status: "busy", rows: emptyCandidates });
        return;
      }
      if (!response.ok) throw new Error("추천 API 요청 실패");
      let payload;
      if (streaming) {
        for await (const { type, data } of readSseEvents(response)) {
          if (controller.signal.aborted) return;
          if (type === "error") throw new Error("추천 분석 실패");
          if (type === "facility" && data) {
            const progress = JSON.parse(data);
            if (!request.preferences?.includes(progress.facility?.preference)) continue;
            setResult(current => {
              const previous = current?.request === request ? current.facilityProgress ?? emptyCandidates : emptyCandidates;
              return {
                request, status: "loading", rows: emptyCandidates,
                facilityProgress: [...previous, progress],
              };
            });
          }
          if (type === "result" && data) payload = JSON.parse(data);
        }
      } else {
        payload = await response.json();
      }
      if (payload?.stage !== request.stage || !Array.isArray(payload.candidates)) {
        throw new Error("통근 후보 응답 형식 오류");
      }
      if (!controller.signal.aborted) setResult(rankingResult(request, payload));
    }).catch(() => {
      if (!controller.signal.aborted) setResult({ request, status: "error", rows: emptyCandidates });
    });
    return () => controller.abort();
  }, [request, attempt, workflowId]);

  if (!request) return { status: "idle", rows: emptyCandidates };
  if (result?.request !== request) return { status: "loading", rows: emptyCandidates };
  return {
    ...result,
    answer: async answer => {
      const pending = result.pending;
      const token = getMaruAccessToken();
      if (!pending || !token || result.status !== "question") return;
      const controller = new AbortController();
      graphRequest.current?.abort();
      graphRequest.current = controller;
      setResult({ request, status: "loading", rows: emptyCandidates });
      try {
        const payload = await submitMaruRanking(maruRankingPath + "/" + encodeURIComponent(pending.run_id)
          + "/answer", { answer }, token, controller.signal);
        if (!controller.signal.aborted) setResult(rankingResult(request, payload.ranking, payload));
      } catch {
        if (!controller.signal.aborted) setResult({ request, status: "error", rows: emptyCandidates });
      }
    },
    retry: () => {
      setResult(null);
      setAttempt(previous => previous + 1);
    },
  };
}

function rentPeriod(housing) {
  const last = housing?.transactionMonth;
  if (!last) return "";
  const first = housing.firstTransactionMonth;
  return (first && first !== last ? first + "~" + last : last) + " 계약분 · ";
}

function ServerMarket({ row, answers }) {
  const type = answers[step.lease];
  return <div className="maru-market">
    <small>{row.housing?.source === "DEMO" ? "시연용 동네 시세" : "동네 시세"}</small>
    <h3>{serverPriceLabel(row, type)}</h3>
    {row.housing?.transactionCount > 0 && <p>
      {rentPeriod(row.housing)}집계 거래 {row.housing.transactionCount}건
      {row.housing.medianDepositWon == null && " · 표본이 적어 중앙값을 내지 않았어요"}
    </p>}
    {row.housing && row.housing.transactionCount === 0 && <p>{rentPeriod(row.housing)}이 동네의 해당 유형 실거래가 없어요.</p>}
    {row.housing?.districtReference && <p>
      {districtPriceLabel(row, type)
        ? "동네 거래가 적어 " + row.housing.districtReference.districtName + " 전체 거래 "
          + row.housing.districtReference.transactionCount + "건의 중앙값을 참고로 보여 드려요. 동네마다 차이가 클 수 있어요."
        : row.housing.districtReference.districtName + " 전체로 봐도 거래가 "
          + row.housing.districtReference.transactionCount + "건뿐이라 참고 중앙값을 내지 않았어요."}
    </p>}
    <p>전용면적, 관리비, 예산 충족 여부는 개별 매물에서 확인할 수 있어요.</p>
  </div>;
}

const preferenceWeightFormat = new Intl.NumberFormat("ko-KR", { style: "percent", maximumFractionDigits: 1 });

function ScoreReasons({ row }) {
  if (!row.scoreReasons.length) return <p>비교할 수 있는 점수 항목이 없어요.</p>;
  return <ul>{row.scoreReasons.map(({ criterion, score, explanation, appliedWeight }) =>
    <li key={criterion}><strong>{criterionLabel(criterion)} {score}점</strong>
      {Number.isFinite(appliedWeight) && <> · 가중치 {preferenceWeightFormat.format(appliedWeight)}</>} · {explanation}</li>)}</ul>;
}

const requirementStatusLabels = {
  MATCHED: "충족",
  NEEDS_REVIEW: "미확인",
  NOT_MATCHED: "미충족",
};

// 서버 설명 API가 받는 형태(MaruChatController.validExplanationFacts)와 길이 한도(480자)에 맞춰 줄입니다.
const maxExplanationFacts = 480;
// 서버 검증(MaruChatController.validExplanationFacts)과 같은 글자 수 한도입니다.
const maxFactText = 120;
const factText = text => typeof text === "string" && text.length > maxFactText ? text.slice(0, maxFactText - 1) + "…" : text;
function explanationFacts(base, criteria) {
  const attempts = [
    criteria,
    criteria.map(({ other, ...rest }) => rest),
    criteria.slice(0, 1).map(({ other, ...rest }) => rest),
    criteria.slice(0, 1).map(({ name, higher }) => ({ name, higher })),
    [],
  ];
  for (const attempt of attempts) {
    const text = JSON.stringify({ ...base, criteria: attempt });
    if (text.length <= maxExplanationFacts) return text;
  }
  return "";
}

function ServerRecommendationReason({ rows, environmentOrder, onRetry, onEdit, graphExplanation }) {
  const ranked = rows.filter(row => row.status === "MATCHED" && row.rank != null);
  const leader = ranked.find(row => row.rank === 1);
  const leaders = ranked.filter(row => row.rank === 1);
  const comparison = ranked.find(row => row.rank === 2);
  const tied = leaders.length > 1;
  const sameScore = Boolean(comparison && leader?.totalScore === comparison.totalScore);
  const hasWalkingCriterion = leader?.scoreReasons.some(reason => !areaScorePreferences.has(reason.criterion));
  const reasonByKey = new Map(leader?.scoreReasons.map(reason => [reason.criterion, reason]));
  const comparisonByKey = new Map(comparison?.scoreReasons.map(reason => [reason.criterion, reason]));
  const priority = [...new Set([...environmentOrder.map(rankingPreference), ...reasonByKey.keys()])];
  const comparedKeys = priority.filter(key => reasonByKey.has(key) && comparisonByKey.has(key));
  const advantage = comparedKeys.find(key => reasonByKey.get(key).score > comparisonByKey.get(key).score);
  const tradeoff = comparedKeys.find(key => reasonByKey.get(key).score < comparisonByKey.get(key).score);
  const anchor = priority.find(key => reasonByKey.has(key));
  const comparisonKeys = [...new Set([advantage, tradeoff, ...comparedKeys])].filter(Boolean).slice(0, 2);
  const facts = leader && !tied && !sameScore ? explanationFacts({
    rankType: "통근 조건을 충족한 동네의 생활환경 순위",
    primary: { name: factText(leader.name), score: leader.totalScore, rank: leader.rank },
    comparison: comparison ? { name: factText(comparison.name), score: comparison.totalScore, rank: comparison.rank } : null,
  }, (comparison ? comparisonKeys : [anchor].filter(Boolean)).map(key => ({
    name: factText(criterionLabel(key)), primary: factText(reasonByKey.get(key).explanation),
    other: factText(comparisonByKey.get(key)?.explanation),
    higher: !comparisonByKey.has(key) || reasonByKey.get(key).score === comparisonByKey.get(key).score
      ? null : reasonByKey.get(key).score > comparisonByKey.get(key).score ? leader.name : comparison.name,
  }))) : "";
  const [aiExplanation, setAiExplanation] = useState(null);
  useEffect(() => {
    if (graphExplanation != null || !facts || !getMaruAccessToken()) return;
    const controller = new AbortController();
    // Defer the request so StrictMode's setup and cleanup do not start a duplicate stream.
    const start = window.setTimeout(async () => {
      let text = "";
      try {
        const status = await readMaruReply(facts, controller.signal, fragment => {
          if (!controller.signal.aborted) {
            text += fragment;
            setAiExplanation({ facts, text, complete: false });
          }
        }, undefined, "explanation");
        if (!controller.signal.aborted && status === "done" && text.trim()) {
          setAiExplanation({ facts, text, complete: true });
        }
      } catch {
        if (!controller.signal.aborted) setAiExplanation(null);
      }
    }, 0);
    return () => {
      window.clearTimeout(start);
      controller.abort();
    };
  }, [facts, graphExplanation]);
  const currentExplanation = aiExplanation?.facts === facts ? aiExplanation : null;
  const explanation = graphExplanation ?? (currentExplanation?.text.trim() ? currentExplanation.text : "");
  const explanationLabel = explanation
    ? graphExplanation != null || currentExplanation.complete ? "AI 순위 설명" : "AI 순위 설명 작성 중"
    : "기본 순위 안내";

  if (!leader) {
    // 순위가 없을 때도 결론 자리에 이유와 다음 행동을 보여줍니다.
    const matched = rows.some(row => row.status === "MATCHED");
    const review = rows.some(row => row.status === "NEEDS_REVIEW");
    const [title, text, action] = matched
      ? ["순위 없이 보여드려요", "통근 조건을 충족한 동네를 찾았지만, 공통으로 비교할 생활환경 자료가 없어 순위를 매기지 않았어요.", null]
      : review
        ? ["통근시간을 다시 확인해야 해요", "경로 조회가 끝나지 않아 순위를 정하지 못했어요. 잠시 후 다시 조회하면 순위에 포함될 수 있어요.",
          onRetry && ["다시 조회", onRetry]]
        : ["조건을 조금 바꿔볼까요?", "통근 조건 안에 들어오는 동네가 없어요. 편도 시간이나 교통수단을 바꿔 보세요.",
          onEdit && ["통근 조건 수정", onEdit]];
    return <section className="maru-result-summary" aria-label="마루의 분석 요약">
      <header><div><small>마루의 분석</small><h2>{title}</h2></div></header>
      <p>{text}</p>
      {action && <button type="button" className="maru-primary" onClick={action[1]}>{action[0]}</button>}
    </section>;
  }

  const leaderNames = leaders.map(row => row.name).join("·");
  const closeCandidates = ranked.filter(row => row.rank > 1 && leader.totalScore - row.totalScore <= 5);
  const notable = advantage ?? anchor;
  const fallback = tied
    ? leaderNames + (hasWalkingCriterion
      ? "은 생활환경 점수와 추가 비교 기준이 같아 공동 1위예요."
      : "은 생활환경 점수와 편도 통근시간이 같아 공동 1위예요.")
    : sameScore
      ? leader.name + "은 " + comparison.name + "과 생활환경 점수가 같아요. " + (hasWalkingCriterion
        ? "조건을 충족한 기준점의 가중 평균 도보시간, 편도 통근시간 순으로 비교했어요."
        : "편도 통근시간이 " + leader.commute + "분으로 " + comparison.commute + "분보다 짧아 1위예요.")
      : advantage
        ? leader.name + "은 " + criterionLabel(advantage) + " 점수가 " + comparison.name + "보다 높아요 ("
          + reasonByKey.get(advantage).score + "점 vs " + comparisonByKey.get(advantage).score + "점)."
        : notable
          ? criterionLabel(notable) + " · " + reasonByKey.get(notable).explanation
          : "확인된 항목으로 순위를 매겼어요.";
  return <section className="maru-result-summary" aria-label="마루의 분석 요약">
    <header>
      <div className="maru-result-leader">
        <img src={maruImage} alt="" />
        <div><small>마루의 분석</small>
          <h2><span>{leaderNames}</span> {tied ? "공동 1위" : "1위"}</h2></div>
      </div>
      <strong className="maru-result-score">{leader.totalScore}점</strong>
    </header>
    <div className="maru-explanation" aria-live="polite" aria-busy={Boolean(explanation && graphExplanation == null && !currentExplanation?.complete)}>
      <small className="maru-reply-source">{explanationLabel}</small>
      <p>{explanation || fallback}</p>
    </div>
    {closeCandidates.length > 0 && <p className="maru-close-scores">
      <strong>점수가 가까운 후보</strong>
      {" "}{closeCandidates.map(row => row.name + " " + (leader.totalScore - row.totalScore) + "점 차").join(" · ")}
      {" · "}통근시간과 선호별 결과도 함께 비교해 보세요.
    </p>}
  </section>;
}

function majorRoadReferenceLabel(metric) {
  const percentage = metric?.percentage;
  return Number.isFinite(percentage) && percentage >= 0 && percentage <= 100
    ? resultMoney.format(percentage) + "%"
    : "미확인";
}

const cityReferencePreferences = new Set(["QUIET_AT_NIGHT", "NIGHT_WALK", "AIR_QUALITY", "RUNNING_ROUTE"]);

// PM2.5 values are a single-hour snapshot from Busan's official station table.
const centumEnvironmentReferences = {
  "2635010500": { pm25: 17 },
  "2635010400": { pm25: 15 },
  "2650010400": { pm25: 16 },
};

const nightWalkReferenceChecks = ["cctv", "lighting"];

// 방범 시설은 생활환경 선호와 별개인 참고 정보다. 백엔드가 전국 표준데이터로
// 동네 대표 지점 반경 500m 안의 위치 수를 세어 보내며(같은 좌표는 한 곳), 순위 점수에는 넣지 않는다.
function nightWalkCountLabel(count) {
  return count == null ? "미확인" : count.toLocaleString("ko-KR") + "곳";
}

function nightWalkMapLines(row, checks) {
  const night = row?.nightWalk;
  if (!night) return [];

  const lines = [];
  if (checks.includes("cctv")) {
    // 지자체마다 방범용을 '다목적'으로 분류하기도 해서 합계를 주 지표로 보여 준다.
    lines.push("방범·다목적 CCTV " + nightWalkCountLabel(night.cctvSites));
  }
  if (checks.includes("lighting")) {
    lines.push("보안등 " + nightWalkCountLabel(night.securityLightLocations));
  }
  return lines;
}

function NightWalkPanel({ row, safemapUrl }) {
  const night = row.nightWalk;
  return <section className="maru-detail maru-result-detail maru-night-walk-panel" id="maru-night-walk-panel"
    aria-labelledby="maru-night-walk-title">
    <header className="maru-detail-head">
      <div><h3 id="maru-night-walk-title">{row.name} 밤길 확인</h3>
        <small>동네 대표 지점 반경 500m</small></div>
    </header>
    <div className="maru-detail-body">
      <dl className="maru-night-walk-counts">
        <div><dt>방범·다목적 CCTV</dt><dd>{nightWalkCountLabel(night?.cctvSites)}</dd></div>
        <div><dt>보안등</dt><dd>{nightWalkCountLabel(night?.securityLightLocations)}</dd></div>
      </dl>
      <a className="maru-night-walk-link" href={safemapUrl} target="_blank" rel="noreferrer">
        생활안전지도에서 범죄주의구간 보기 ↗
      </a>
      <small>공개 시설 자료 기준 · 추천 순위에 미반영</small>
      <details>
        <summary>자료 출처와 집계 기준</summary>
        <p>미확인은 자료에서 시설 위치를 확인하지 못한 경우예요. 0곳은 반경 안에 집계된 공개 좌표가 없다는 뜻이에요.</p>
        <p>생활방범 CCTV {nightWalkCountLabel(night?.crimePreventionCctvSites)} · 다목적 CCTV {nightWalkCountLabel(night?.multiPurposeCctvSites)}</p>
        <div className="maru-actions">
          <a href="https://www.data.go.kr/data/15013094/standard.do" target="_blank" rel="noreferrer">CCTV 공공자료</a>
          <a href="https://www.data.go.kr/data/15017320/standard.do" target="_blank" rel="noreferrer">보안등 공공자료</a>
        </div>
      </details>
    </div>
  </section>;
}

function CityEnvironmentReferences({ row, showQuietReference, preferences, nightWalkChecks }) {
  const reference = centumEnvironmentReferences[row.regionCode];
  const night = row.nightWalk;
  const lights = night?.securityLightLocations;
  const crimePreventionSites = night?.crimePreventionCctvSites;
  const multiPurposeSites = night?.multiPurposeCctvSites;
  const cctvSites = night?.cctvSites;
  const nightChecks = nightWalkChecks ?? (preferences.has("NIGHT_WALK") ? ["lighting"] : emptyAnswers);
  return <>
    {showQuietReference && <div className="maru-road-reference">
      <small>큰길에서 조금 떨어진 곳 · 주거 건물과 도로 사이 거리</small>
      <span>주요 도로 100m 이내 주거 건물 비율 <strong>{majorRoadReferenceLabel(row.majorRoadProximity)}</strong></span>
    </div>}
    {preferences.has("QUIET_AT_NIGHT") && <div className="maru-road-reference">
      <small>늦은 밤에도 조용한 곳 · 점수 미반영</small>
      <span>{row.conditionChecks.find(check => check.key === "NIGHTLIFE_DISTRIBUTION")?.explanation
        ?? "주거지 주변 주점 분포를 확인하지 못했어요."}</span>
      <small>2026.09 상가 등록 자료 · 실제 야간 영업시간과 소음은 확인할 수 없어요.</small>
      <a href="https://www.data.go.kr/data/15083033/fileData.do" target="_blank" rel="noreferrer">소상공인시장진흥공단 상가정보</a>
    </div>}
    {preferences.has("GREEN_SURROUNDINGS") && <div className="maru-road-reference">
      <small>초록이 많은 곳 · 주거지 주변 녹지 비율</small>
      <span>{row.scoreReasons.find(reason => reason.criterion === "GREEN_SURROUNDINGS")?.explanation
        ?? "공통으로 비교할 수 있는 녹지 근거를 확인하지 못했어요."}</span>
      <a href="https://esa-worldcover.org/en/data-access" target="_blank" rel="noreferrer">ESA WorldCover 2021 v200</a>
      <small>© ESA WorldCover project 2021 / Contains modified Copernicus Sentinel data (2021) processed by ESA WorldCover consortium</small>
    </div>}
    {nightChecks.length > 0 && <section className="maru-road-reference" aria-label="밤길 확인">
      <h3>밤길 확인</h3>
      <small>동네 대표 지점 반경 500m 내 공개 좌표 집계 · 동네 순위에 미반영</small>
      {nightChecks.includes("lighting") && <>
        <span>보안등 <strong>{nightWalkCountLabel(lights)}</strong></span>
        {night?.securityLightSource && <small>{night.securityLightSource}</small>}
        <a href="https://www.data.go.kr/data/15017320/standard.do" target="_blank" rel="noreferrer">보안등 공공자료</a>
      </>}
      {nightChecks.includes("cctv") && <>
        <span>방범·다목적 CCTV <strong>{nightWalkCountLabel(cctvSites)}</strong></span>
        <small>생활방범 {nightWalkCountLabel(crimePreventionSites)} · 다목적 {nightWalkCountLabel(multiPurposeSites)}
          {" "}· 지자체마다 방범용 CCTV를 '다목적'으로 분류하기도 해서 합계로 비교해 주세요.</small>
        {night?.cctvSource && <small>{night.cctvSource}</small>}
        <a href="https://www.data.go.kr/data/15013094/standard.do" target="_blank" rel="noreferrer">CCTV 공공자료</a>
      </>}
      <small>미확인은 공개 자료에서 이 지점 주변의 시설 위치를 확인하지 못했다는 뜻이에요.</small>
      <small>0곳은 반경 500m 안에서 집계된 공개 좌표가 없다는 뜻이에요.</small>
    </section>}
    {preferences.has("AIR_QUALITY") && <div className="maru-road-reference">
      <small>대기질 측정소 참고 · 점수 미반영</small>
      <span>초미세먼지(PM2.5) <strong>{reference ? reference.pm25 + "㎍/㎥" : "미확인"}</strong></span>
      <small>2026.12.12 19시 한 시점 측정값 · PM10은 원문에서 확인</small>
      <a href="https://heis.busan.go.kr/environmental/air002_2.aspx?itemselect=5" target="_blank" rel="noreferrer">부산시 대기질 자료</a>
    </div>}
  </>;
}

function RecommendationScoreBar({ score, rank, missingLabel = "미산정" }) {
  if (!Number.isFinite(score) || score < 0 || score > 100) return <span className="maru-score-missing">{missingLabel}</span>;
  return <span className="maru-score-bar" data-rank={rank ?? "unranked"}>
    <span className="maru-score-track" aria-hidden="true">
      <span className="maru-score-fill" style={{ width: `${score}%` }} />
    </span>
    <strong>{score}점</strong>
  </span>;
}

function CandidateComparisonTable({ candidates, type, selected, onSelect, label }) {
  return <table className="maru-comparison-table" aria-label={label}>
    <thead><tr><th scope="col">동네</th><th scope="col">생활환경</th><th scope="col">편도 통근</th><th scope="col">동네 시세</th></tr></thead>
    <tbody>{candidates.map(row => {
      const score = row.totalScore ?? row.referenceScore;
      return <tr key={row.regionCode} data-rank={row.rank ?? "unranked"} data-selected={selected === row.name}>
        <th scope="row"><button type="button" aria-label={row.name + " 동네 분석 열기"}
          aria-pressed={selected === row.name} onClick={() => onSelect(row.name)}>
          {rankLabel(row) && <span className="maru-rank-tag">{rankLabel(row)}</span>}
          {row.name}
        </button></th>
        <td><RecommendationScoreBar score={score} rank={row.rank} /></td>
        <td>{row.commute == null ? "미확인" : row.commute + "분"}</td>
        <td>{serverPriceLabel(row, type)}</td>
      </tr>;
    })}</tbody>
  </table>;
}

function FinalCandidateList({ result, type, selected, onSelect, onEdit, onEditPreferences, environmentOrder }) {
  const { status, rows, retry } = result;
  const matched = rows.filter(row => row.status === "MATCHED");
  const hasMatchedScore = matched.some(row => row.totalScore != null);
  const appliedWeights = new Map(matched[0]?.scoreReasons.map(reason => [reason.criterion, reason.appliedWeight]));
  const secondary = [
    ["통근시간 확인 필요", "NEEDS_REVIEW", result.excludedReference],
    ["통근 조건 밖", "NOT_MATCHED", []],
  ];
  const omitted = (result.excludedConfirmed ?? []).filter(key => !cityReferencePreferences.has(key));
  const criteria = [...new Set([
    ...environmentOrder.map(rankingPreference),
    ...matched.flatMap(row => row.scoreReasons.map(reason => reason.criterion)),
    ...omitted,
  ])].filter(key => omitted.includes(key) || matched.some(row => row.scoreReasons.some(reason => reason.criterion === key)));

  return <section className="maru-results maru-result-comparison" aria-label="동네 추천 결과">
    <h2>동네 비교</h2>
    {status === "idle" && <>
      <p role="status">이전 답변을 확인한 뒤 다시 분석해 주세요.</p>
      <button type="button" onClick={onEdit}>추천 조건 수정</button>
    </>}
    {status === "loading" && <Skeleton variant="candidate" count={4} showLabel label="마루가 통근시간과 생활시설 접근성을 비교하고 있어요." />}
    {(status === "error" || status === "busy") && <>
      <p className="maru-reason" role="status">{status === "busy"
        ? "추천 요청이 많아요. 잠시 후 다시 조회해 주세요." : "최종 추천을 불러오지 못했어요."}</p>
      <button type="button" onClick={retry}>다시 조회</button>
    </>}
    {status === "ready" && (rows.length ? <>
      {matched.length > 0 && (
        <CandidateComparisonTable candidates={matched} type={type} selected={selected} onSelect={onSelect} label="통근 조건을 충족한 동네 비교" />
      )}
      {matched.length > 0 && !hasMatchedScore && <div className="maru-comparison-note">
        <p>통근 조건을 충족한 동네는 찾았어요. 생활환경 순위를 계산하려면 비교할 수 있는 선호가 필요해요.</p>
        <button type="button" onClick={onEditPreferences}>생활환경 선호 다시 선택</button>
      </div>}
      {rows.some(isDemoCandidate) && <p>시연용 데이터가 포함되어 있어요.</p>}
      {criteria.length > 0 && matched.length > 0 && <section className="maru-preference-score-panel" aria-label="선호 항목별 점수 비교">
        <h3>선호 항목별 점수 비교</h3>
        <div className="maru-preference-score-scroll">
          <table className="maru-comparison-table" aria-label="선호 항목별 점수와 적용 가중치">
            <thead><tr><th scope="col">선호 항목</th><th scope="col" className="maru-preference-weight">적용 가중치</th><th scope="col">동네별 점수 · 0–100점</th></tr></thead>
            <tbody>{criteria.map(key => <tr key={key}><th scope="row">{criterionLabel(key)}</th>
              <td className="maru-preference-weight">{omitted.includes(key) ? "비교 제외"
                : Number.isFinite(appliedWeights.get(key)) ? preferenceWeightFormat.format(appliedWeights.get(key)) : "미확인"}</td>
              <td><ul className="maru-score-series">{matched.map(row => {
                const reason = row.scoreReasons.find(item => item.criterion === key);
                const evidence = row.walkingEvidence?.[key];
                const shortName = row.name.trim().split(/\s+/).at(-1);
                const ambiguous = matched.some(other => other !== row && other.name.trim().split(/\s+/).at(-1) === shortName);
                let status = "자료 부족";
                if (evidence?.quotaExceeded) status = "도보 API 한도 초과";
                else if (evidence?.budgetExhausted) status = "분석 요청 한도 도달";
                else if (evidence && evidence.measuredCount === evidence.sampleCount) status = "경로 확인 · 비교 제외";
                return <li key={row.regionCode}>
                  <span className="maru-score-series-name" title={row.name}>{ambiguous ? row.name : shortName}</span>
                  <RecommendationScoreBar score={reason?.score} rank={row.rank} missingLabel={status} />
                  {reason?.score === 0 && evidence?.measuredCount > 0 && <small>확인한 경로 중 조건 충족 없음</small>}
                </li>;
              })}</ul></td>
            </tr>)}</tbody>
          </table>
        </div>
      </section>}
      {omitted.length > 0 && <p className="maru-comparison-note">공통 비교에 필요한 자료를 확보하지 못해 점수에서 제외한 항목 · {omitted.map(criterionLabel).join(", ")}</p>}
      {secondary.map(([label, group, missing]) => {
        const candidates = rows.filter(row => row.status === group);
        return candidates.length > 0 && <details key={group} className="maru-comparison-more" open={matched.length === 0 ? true : undefined}>
          <summary>{label} {candidates.length}곳</summary>
          <CandidateComparisonTable candidates={candidates} type={type} selected={selected} onSelect={onSelect} label={label} />
          {missing?.filter(key => !cityReferencePreferences.has(key)).length > 0 &&
            <p className="maru-comparison-note">표본 부족 · {missing.filter(key => !cityReferencePreferences.has(key)).map(criterionLabel).join(", ")}</p>}
        </details>;
      })}
      {environmentOrder.some(card => rankingPreference(card) === "PARK") && <p className="maru-comparison-note">
        공원·산책로는 카카오에 등록된 장소까지의 도보 접근성을 비교해요.
      </p>}
    </> : <><p>조회된 동네가 없어요.</p><button type="button" onClick={onEdit}>추천 조건 수정</button></>)}
  </section>;
}

function getMaruAccessToken() {
  return getServerSession()?.token ?? null;
}

async function readMaruReply(message, signal, appendText, receiveSuggestion, purpose = "commute", context) {
  const token = getMaruAccessToken();
  if (!token) return "login-required";
  const response = await fetch("/api/maru/chat/stream", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "text/event-stream",
      Authorization: "Bearer " + token,
    },
    body: JSON.stringify({
      message,
      ...(purpose === "walking" && { walkingLimit: true }),
      ...(purpose === "preferences" && { interpretPreferences: true }),
      ...(purpose === "housing" && { housingContext: context }),
      ...(purpose === "commute" && context && { commuteContext: context }),
      ...(purpose === "explanation" && { explainRecommendation: true }),
    }),
    signal,
  });
  if (response.status === 401) return "login-required";
  if (response.status === 429 || response.status === 503) return "rate-limited";
  let complete = false;
  for await (const { type, data } of readSseEvents(response)) {
    if (type === "done") {
      complete = true;
      continue;
    }
    if ((type !== "message" && type !== purpose) || !data) continue;
    const payload = JSON.parse(data);
    if (type === "commute") receiveSuggestion?.(parseCommuteSuggestion(payload));
    else if ((type === "housing" || type === "preferences") && payload && typeof payload === "object") receiveSuggestion?.(payload);
    else if (type === "walking" && Number.isInteger(payload?.minutes) && payload.minutes > 0 && payload.minutes <= 180) {
      receiveSuggestion?.(payload.minutes);
    } else if (typeof payload?.text === "string") appendText(payload.text);
  }
  if (!complete) throw new Error("Maru stream closed without completion");
  return "done";
}

async function* readSseEvents(response) {
  if (!response.ok || !response.body || !response.headers.get("content-type")?.includes("text/event-stream")) {
    throw new Error("Event stream unavailable");
  }
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  let reachedEnd = false;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) {
        reachedEnd = true;
        return;
      }
      buffer += value;

      // An HTTP chunk can end in the middle of a line or event.
      const events = buffer.split(/\r?\n\r?\n/);
      buffer = events.pop();
      for (const event of events) {
        const lines = event.split(/\r?\n/);
        const type = lines.find(line => line.startsWith("event:"))?.slice(6).trim() ?? "message";
        const data = lines.filter(line => line.startsWith("data:"))
          .map(line => line.slice(5).replace(/^ /, "")).join("\n");
        yield { type, data };
      }
    }
  } finally {
    if (!reachedEnd) await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

const emptyAnswers = [];
const demoQuestionOrder = names.map((_, index) => index).filter(index => index !== step.arrival);
const monthlyCostStep = totalSteps;
const maruQuestionOrder = [
  step.city, step.mode, step.range, step.lease, step.building, step.room, step.budget, step.deposit,
  monthlyCostStep, step.environment,
];
// 진행 표시줄의 주제와, 끝난 주제를 다시 고를 때 돌아갈 첫 질문입니다.
const chatTopics = [
  ["commute", "출퇴근 경로", step.mode],
  ["housing", "집 형태와 예산", step.lease],
  ["environment", "선호하는 동네 환경", step.environment],
  ["result", "추천 동네", null],
];

function chatTopic(index) {
  if (index === step.environment) return "environment";
  return index < step.lease ? "commute" : "housing";
}

function chatStepLabel(index, centumOnly) {
  if (index === monthlyCostStep) return "월 지출";
  if (centumOnly && index === step.range) return "편도 시간";
  return names[index];
}

const maruChatStyles = `
  .maru-facility-filters {
    flex-basis: 100%; display: flex; flex-wrap: wrap; align-items: center; gap: 4px 8px;
  }
  .maru-facility-filters [role="group"] {
    display: flex; flex-wrap: wrap; gap: 4px; pointer-events: auto;
  }
  .maru-facility-filters button {
    min-height: 26px; padding: 3px 8px; border-radius: 999px; font-size: 11px; background: var(--maru-paper);
  }
  .maru-facility-filters button[aria-pressed="true"] { background: #51504d; color: #fff; }
  .maru-facility-filters small {
    padding: 3px 7px; border-radius: 5px; background: var(--maru-paper); font-size: 11px;
  }
  .maru-map-notice {
    position: absolute; z-index: 605; left: 10px; right: 10px; bottom: 12px; display: flex; flex-wrap: wrap;
    align-items: center; gap: 6px 10px; width: fit-content; max-width: calc(100% - 20px);
    padding: 7px 10px; border-radius: 10px; background: var(--maru-paper); color: var(--maru-ink);
    box-shadow: 0 2px 10px #2f2e2b30; font-size: 13px;
  }
  .maru-map-notice.warning { background: #fff3d2; color: #6b3f10; }
  .maru-map-notice button { min-height: 28px; padding: 3px 9px; font-size: 12px; }
  .maru-restart { margin-right: auto; color: var(--maru-muted); }
  .maru-saved-basics { margin-top: 12px; border-top: 1px solid var(--maru-line); padding-top: 8px; }
  .maru-saved-basics summary { cursor: pointer; color: var(--maru-green); font-size: 14px; }
  @media (min-width: 821px) {
    .maru-chat .maru-layout.maru-results-layout { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); }
    .maru-chat .maru-results-layout .maru-stage { grid-template-rows: minmax(320px, 1.2fr); }
  }
  .maru-housing-choice { display: grid; gap: 6px; margin-top: 10px; }
  .maru-housing-choice .maru-choices { margin: 0; }
  /* AiRecommendationPage.css의 .maru-flow button[aria-pressed] 규칙보다 우선하도록 범위를 한 단계 더 좁힙니다. */
  .maru-flow .maru-housing-choice button[aria-pressed="true"] { border-color: var(--maru-green); background: var(--maru-green); color: #fff; }
  .maru-chat-notice { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 10px; }
  .maru-map .maru-map-anchor { display: block; width: max-content; padding: 0; border: 0; background: transparent; }
  .maru-map-anchor .maru-pin, .maru-map-anchor .maru-marker { transform: none; position: relative; }
  .maru-pin-night { font-size: 11px; color: var(--maru-ink); line-height: 1.25; }
  .maru-pin-night:first-of-type { margin-top: 2px; }
  .maru-map .maru-facility-pin {
    box-sizing: border-box; display: grid; place-items: center; border: 2px solid white;
    min-width: 34px; min-height: 26px; padding: 0 5px; border-radius: 13px; background: var(--facility-color, #51504d);
    box-shadow: 0 2px 6px rgb(0 0 0 / .35); color: white; font-size: 11px; font-weight: 800;
  }
  .maru-map .maru-facility-pin:hover:not(:disabled) {
    background: var(--facility-color, #51504d); color: white; transform: scale(1.12);
    box-shadow: 0 0 0 3px rgb(255 255 255 / .9), 0 3px 10px rgb(0 0 0 / .35);
  }
  .maru-facility-dot {
    display: inline-block; width: 9px; height: 9px; margin-right: 5px; border-radius: 50%;
    border: 1.5px solid white; background: var(--facility-color, #51504d); box-shadow: 0 0 0 1px rgb(0 0 0 / .15);
    vertical-align: -1px;
  }
  /* 생활시설 핀이 보일 때는 동네 시세 카드를 작고 반투명하게 줄여 지도와 시설이 비쳐 보이게 합니다. */
  .maru-facility-view .maru-pin,
  .maru-facility-view .maru-pin.chosen,
  .maru-facility-view .maru-pin.excluded {
    min-width: 0; padding: 3px 8px; gap: 1px;
    background: rgb(255 255 255 / .58); border-color: rgb(255 255 255 / .75);
    -webkit-backdrop-filter: blur(1.5px); backdrop-filter: blur(1.5px);
    box-shadow: 0 1px 4px rgb(0 0 0 / .14); transition: background 150ms, box-shadow 150ms;
  }
  .maru-facility-view .maru-pin.chosen { box-shadow: 0 0 0 2px rgb(var(--color-primary-rgb) / .55), 0 1px 4px rgb(0 0 0 / .14); }
  .maru-facility-view .maru-pin-price { font-size: 12px; }
  .maru-facility-view .maru-pin-name, .maru-facility-view .maru-pin-status { font-size: 10px; }
  .maru-facility-view .maru-map-anchor:hover .maru-pin,
  .maru-facility-view .maru-map-anchor:focus-visible .maru-pin { background: var(--maru-paper); box-shadow: 0 3px 10px rgb(0 0 0 / .2); }
  .maru-facility-popup { max-width: 265px; padding: 9px 24px 9px 10px; white-space: normal; }
  @media (prefers-reduced-motion: no-preference) {
    .maru-facility-pin { animation: maru-facility-appear 220ms ease-out; }
  }
  @keyframes maru-facility-appear { from { opacity: 0; scale: .7; } to { opacity: 1; scale: 1; } }
  .maru-facility-popup .maru-facility-name { font-weight: 750; }
  .maru-facility-popup p { margin: 6px 0 0; }
  .maru-analysis-container > .maru-chat { border: 0; border-radius: 0; }
  .maru-analysis-container .maru-welcome {
    min-height: 100vh; min-height: 100dvh;
    align-content: center;
  }
  .maru-chat .maru-entrance { position: relative; isolation: isolate; justify-self: center; width: min(100%, 360px); aspect-ratio: 1.05; border: 0; border-radius: 0; padding: 0; background: transparent; animation: none; }
  .maru-entrance::before, .maru-door { position: absolute; inset: 7% 36% 2% 6%; border-radius: 18px 18px 4px 4px; }
  .maru-entrance::before { content: ""; border: 7px solid var(--maru-paper); background: var(--color-primary-tint); box-shadow: 0 10px 30px rgb(var(--color-primary-rgb) / .14); }
  .maru-door { background: linear-gradient(150deg, var(--color-primary), var(--maru-green)); border: 2px solid var(--maru-line); transform-origin: left center; transform: perspective(700px) rotateY(-68deg); }
  .maru-door::after { content: ""; position: absolute; top: 51%; right: 13%; width: 10px; height: 10px; border-radius: 50%; background: var(--maru-paper); }
  .maru-chat .maru-entrance img { position: absolute; z-index: 1; right: 0; bottom: 0; width: 78%; height: 100%; max-height: none; object-fit: contain; object-position: center bottom; animation: none; }
  .maru-chat .maru-layout { grid-template-columns: minmax(0, 2fr) minmax(0, 1fr); min-height: 550px; height: 100vh; height: 100dvh; }
  .maru-chat .maru-stage {
    display: grid; grid-template-rows: repeat(2, minmax(210px, 1fr)); grid-auto-rows: auto;
    container-type: inline-size; overflow: auto; padding: 16px; gap: 14px; background: var(--maru-soft);
  }
  .maru-chat .maru-stage .maru-map-wrap,
  .maru-map-placeholder { border: 1px solid var(--maru-line); border-radius: 12px; overflow: hidden; }
  .maru-map-placeholder { display: grid; place-items: center; margin: 0; padding: 16px; text-align: center; color: var(--maru-muted); background: var(--maru-paper); }
  .maru-chat .maru-conversation {
    --maru-chat-inset: clamp(14px, 2vw, 28px);
    --maru-chat-width: 880px;
    display: flex; flex-direction: column; overflow: hidden; padding: 0; background: var(--maru-soft);
  }
  .maru-chat-thread { overflow: auto; flex: 1; min-height: 0; padding: var(--maru-chat-inset); scrollbar-width: none; }
  .maru-chat-thread::-webkit-scrollbar { display: none; }
  .maru-chat-thread .maru-results { border-top: 0; }
  .maru-chat-body { min-width: 0; max-width: var(--maru-chat-width); margin-inline: auto; }
  .maru-saved-conditions {
    min-height: 0; overflow: auto; padding: 14px; border: 1px solid var(--maru-line);
    border-radius: 10px; background: var(--surface-card); color: var(--maru-ink);
  }
  .maru-saved-conditions h3 { margin: 0; font-size: clamp(17px, 5cqi, 23px); }
  .maru-saved-conditions dl {
    display: grid; grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: clamp(10px, 4cqi, 20px); margin: clamp(10px, 4cqi, 18px) 0 0;
  }
  .maru-saved-conditions dl div { display: grid; align-content: start; gap: 3px; }
  .maru-saved-conditions dt { color: var(--maru-muted); font-size: clamp(12px, 3.4cqi, 15px); }
  .maru-saved-conditions dd { margin: 0; font-size: clamp(14px, 4cqi, 18px); font-weight: 700; overflow-wrap: anywhere; }
  .maru-saved-conditions p { margin: 6px 0 0; color: var(--maru-muted); font-size: clamp(13px, 3.6cqi, 16px); }
  .maru-chat-transcript { display: grid; gap: 24px; margin: 0 0 22px; padding: 0; list-style: none; }
  .maru-history-summary { margin-bottom: 16px; cursor: pointer; color: var(--maru-muted); }
  .maru-chat-exchange { min-width: 0; display: grid; gap: 10px; }
  .maru-chat-user { justify-self: end; width: fit-content; max-width: 85%; margin-left: auto; padding: 10px 14px; border-radius: 16px 16px 5px 16px; background: var(--maru-green); color: #fff; overflow-wrap: anywhere; }
  .maru-chat .maru-chat-bubble { width: fit-content; max-width: min(100%, 760px); margin-right: auto; padding: 12px 15px; border-radius: 5px 16px 16px 16px; background: var(--surface-card); }
  .maru-chat-bubble small { color: var(--maru-green); font-weight: 700; }
  .maru-chat .maru-chat-bubble.maru-night-walk-guide {
    box-sizing: border-box; width: 100%; max-width: 760px;
    margin-bottom: 10px; padding: clamp(12px, 1.3vw, 18px);
  }
  .maru-chat .maru-chat-thread .maru-night-walk-guide p {
    margin: 6px 0 0; font-size: clamp(14px, 1.1vw, 16px); line-height: 1.55;
  }
  .maru-night-walk-guide strong { color: var(--maru-ink); }
  .maru-safemap-link { margin-top: 10px; padding-top: 10px; border-top: 1px dashed var(--maru-line); }
  .maru-chat .maru-chat-thread .maru-safemap-link p { margin-top: 0; font-size: clamp(13px, 1vw, 15px); }
  .maru-safemap-link a {
    display: inline-block; margin-top: 6px; padding: 6px 11px; border-radius: 999px;
    background: var(--maru-green); color: #fff; font-size: 13px; font-weight: 700; text-decoration: none;
  }
  .maru-safemap-link a:hover, .maru-safemap-link a:focus-visible { filter: brightness(1.08); }
  .maru-safemap-link small { display: block; margin-top: 6px; color: var(--maru-muted); font-weight: 500; }
  .maru-chat .maru-chat-thread p { font-size: clamp(16px, 1.2vw, 18px); line-height: 1.7; }
  .maru-chat :is(.maru-chat-bubble, .maru-chat-user) > p { max-width: 60ch; overflow-wrap: anywhere; }
  .maru-chat .maru-chat-user p { color: inherit; }
  .maru-chat .maru-input { flex-wrap: nowrap; }
  .maru-workplace-scope { margin-top: 14px; color: var(--maru-muted); }
  .maru-workplace-scope summary { cursor: pointer; font-size: 14px; }
  .maru-workplace-scope .maru-choices { margin-top: 8px; }
  .maru-workplace-results { display: grid; gap: 8px; margin-top: 12px; }
  .maru-chat .maru-workplace-results button {
    display: flex; align-items: center; justify-content: space-between; gap: 12px;
    min-height: 46px; padding: 10px 14px; font-size: 16px; line-height: 1.5; text-align: left; overflow-wrap: anywhere;
  }
  .maru-workplace-results button::after {
    content: ""; flex: none; width: 7px; height: 7px; border: solid currentColor; border-width: 1.5px 1.5px 0 0; transform: rotate(45deg);
  }
  .maru-chat .maru-input input { min-height: 42px; padding: 9px 12px; font-size: 15px; }
  .maru-chat-opening { display: grid; gap: 12px; margin-bottom: 24px; }
  .maru-chat-current { display: grid; gap: 16px; }
  .maru-chat-controls {
    flex: none; display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 6px;
    padding: 8px var(--maru-chat-inset); background: var(--surface-card);
  }
  .maru-chat-controls button { min-height: 34px; padding: 4px 9px; }
  .maru-composer + .maru-chat-controls { padding-top: 0; }
  .maru-chat .maru-composer {
    flex: none; overflow: hidden; padding: 12px var(--maru-chat-inset); background: var(--surface-card);
  }
  .maru-chat .maru-composer-fields {
    box-sizing: border-box; max-width: var(--maru-chat-width); margin-inline: auto; gap: 8px;
  }
  .maru-chat .maru-composer input { min-height: 46px; }
  .maru-flow .maru-send-button { display: grid; place-items: center; width: 42px; height: 42px; align-self: center; margin-right: 5px; padding: 9px; border-radius: 10px; }
  .maru-send-button svg { width: 23px; height: 23px; }
  .maru-chat .maru-results-layout .maru-chat-body { display: block; max-width: none; }
  .maru-result-summary { display: grid; gap: 8px; padding: 15px; border: 1px solid var(--maru-line); border-radius: 14px; background: var(--surface-card); }
  .maru-result-summary header { display: flex; align-items: start; justify-content: space-between; gap: 8px; }
  .maru-result-summary h2 { font-size: clamp(18px, 1.7vw, 24px); margin: 3px 0 0; }
  .maru-result-summary p { margin: 0; }
  .maru-analysis-choices { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; width: 100%; }
  .maru-flow .maru-analysis-choices button { display: grid; gap: 6px; align-content: start; text-align: left; padding: 16px; }
  .maru-analysis-choices strong { font-size: 15px; }
  .maru-analysis-choices small { line-height: 1.45; font-weight: 400; font-size: 12px; }
  .maru-analysis-choices .maru-primary small { color: inherit; }
  .maru-preference-edit-panel { margin-top: 16px; }
  .maru-preference-edit-panel header { align-items: center; flex-wrap: wrap; }
  .maru-preference-edit-panel header p { margin-top: 4px; font-size: 13px; }
  .maru-preference-edit-panel ul { list-style: none; padding: 0; margin: 0; }
  .maru-preference-edit-panel li { display: flex; justify-content: space-between; align-items: center; gap: 12px; border-top: 1px solid var(--maru-line); padding: 10px 0; }
  .maru-preference-edit-panel li small { display: block; margin-top: 3px; }
  .maru-preference-edit-panel li button { flex: none; }
  .maru-reply-source {
    display: inline-block; margin-bottom: 4px; padding: 2px 7px; border-radius: 999px;
    background: var(--maru-soft); font-size: 11px; font-weight: 700;
  }
  .maru-result-summary small { color: var(--maru-muted); }
  .maru-result-score { flex: none; padding: 5px 9px; border-radius: 8px; background: var(--maru-soft); color: var(--maru-green); }
  .maru-flow .maru-close-scores { padding: 8px 10px; background: var(--color-info-soft, #f4f3ef); border-radius: 8px; }
  .maru-flow .maru-result-comparison { overflow: visible; max-height: none; padding: 12px 0 0; }
  .maru-result-comparison h2 { margin-bottom: 10px; }
  .maru-comparison-table {
    width: 100%; border-collapse: separate; border-spacing: 0; border: 1px solid var(--maru-line); border-radius: 12px;
    table-layout: fixed; overflow: hidden; background: var(--maru-paper); font-size: 13px;
  }
  .maru-comparison-table th, .maru-comparison-table td {
    padding: 9px clamp(4px, 1vw, 12px); text-align: left; vertical-align: middle; overflow-wrap: anywhere;
  }
  .maru-comparison-table thead { background: var(--color-surface-soft); color: var(--maru-muted); }
  .maru-comparison-table tbody tr > * { border-top: 1px solid var(--maru-line); }
  .maru-comparison-table tbody tr[data-selected="true"] { background: var(--color-info-soft, #f4f3ef); }
  .maru-comparison-table th:first-child { width: 28%; }
  .maru-comparison-table th:last-child { width: 29%; }
  .maru-flow .maru-comparison-table button {
    display: flex; align-items: center; flex-wrap: wrap; gap: 4px; min-height: 30px; padding: 2px;
    border: 0; background: transparent; color: var(--maru-green); font-weight: 800; font-size: inherit; text-align: left;
  }
  .maru-comparison-table button:hover { text-decoration: underline; }
  .maru-rank-tag { font-size: 11px; font-weight: 750; white-space: nowrap; }
  .maru-flow .maru-comparison-note { margin: 8px 0; color: var(--maru-muted); font-size: 12px; }
  .maru-preference-score-panel {
    margin: 16px 0 10px;
    padding: 14px;
    border: 1px solid var(--maru-line);
    border-radius: 14px;
    background: var(--surface-card);
  }
  .maru-flow .maru-preference-score-panel h3 {
    margin: 0 0 12px;
    color: var(--maru-green);
    font-size: 16px;
    font-weight: 800;
  }
  .maru-preference-score-scroll { overflow-x: auto; }
  .maru-preference-score-panel .maru-comparison-table th:first-child { width: 24%; }
  .maru-preference-score-panel .maru-comparison-table th:last-child { width: auto; }
  .maru-preference-score-panel .maru-comparison-table { min-width: 30rem; }
  .maru-preference-score-panel .maru-comparison-table th:not(:first-child) { text-align: center; }
  .maru-preference-score-panel .maru-comparison-table td { text-align: center; white-space: nowrap; }
  .maru-comparison-more { margin-top: 8px; }
  .maru-comparison-more summary { padding: 8px 0; color: var(--maru-green); cursor: pointer; font-size: 13px; font-weight: 700; }
  .maru-comparison-layout .maru-result-detail {
    display: flex; flex-direction: column; max-height: none; min-height: 0; overflow: hidden;
    border: 1px solid var(--maru-line); border-radius: 12px; padding: 0; background: var(--surface-card);
  }
  .maru-result-detail .maru-detail-head { padding: 11px 13px; border-bottom: 1px solid var(--maru-line); }
  .maru-detail-body { min-height: 0; overflow: auto; padding: 12px 13px; }
  .maru-detail-body ul { margin: 6px 0 12px; padding-left: 16px; font-size: 13px; display: grid; gap: 5px; }
  .maru-detail-facts { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
  .maru-detail-facts > * { padding: 8px 10px; border-radius: 8px; background: var(--color-surface-soft); }
  .maru-detail-body .maru-detail-note { margin-top: 8px; }
  .maru-road-reference { display: grid; gap: 2px; margin: 8px 0; padding-top: 7px; border-top: 1px solid var(--maru-line); }
  .maru-road-reference small { color: var(--maru-muted); }
  .maru-map .maru-focus-marker { white-space: nowrap; font-size: 11px; }
  .maru-map .maru-facility-pin { white-space: nowrap; }
  .maru-chat .maru-stage:has(.maru-result-detail) { grid-template-rows: minmax(260px, 1fr) minmax(210px, .82fr); }
  @media (max-width: 820px) {
    .maru-chat .maru-layout.maru-comparison-layout { grid-template-rows: auto auto; }
    .maru-chat .maru-comparison-layout .maru-chat-thread { overflow: visible; }
    .maru-chat .maru-comparison-layout .maru-stage { grid-template-rows: 285px auto; }
    .maru-comparison-layout .maru-detail-body { overflow: visible; }
  }
  .maru-chat .maru-chat-current .maru-choices { display: flex; flex-wrap: wrap; gap: 8px; margin: 0; }
  .maru-preference-picker { min-width: 0; padding-block: 12px; color: var(--maru-ink); }
  .maru-preference-picker > p { margin: 8px 0 18px; line-height: 1.55; }
  .maru-chat .maru-chat-current .maru-preference-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 10rem), 1fr));
    gap: 8px;
    margin: 0 0 16px;
  }
  .maru-chat .maru-preference-picker .maru-preference-grid button {
    position: relative; min-height: 54px; padding: 10px 28px 10px 13px;
    text-align: start; word-break: keep-all; overflow-wrap: anywhere;
  }
  .maru-preference-grid button[aria-pressed="true"]::after {
    content: ""; position: absolute; inset: 14px 12px auto auto; width: 6px; height: 10px;
    border: solid currentColor; border-width: 0 2px 2px 0; transform: rotate(45deg);
  }
  .maru-preference-grid button small { margin-top: 3px; font-size: 13px; line-height: 1.5; }
  .maru-chat .maru-preference-picker > .maru-choices + .maru-actions {
    margin-top: 14px; padding-top: 12px;
  }
  .maru-chat .maru-group-progress > div > span[data-state="current"],
  .maru-chat .maru-group-progress > div > span[data-state="complete"] { background: var(--color-accent); }
  .maru-chat .maru-group-progress [aria-current="step"] { color: var(--color-accent-ink); }
  .maru-typing { display: flex; gap: 5px; align-items: center; height: 14px; }
  .maru-typing i { width: 6px; height: 6px; border-radius: 50%; background: var(--maru-green); }
  @media (max-width: 820px) {
    .maru-chat .maru-layout { grid-template-columns: minmax(0, 1fr); grid-template-rows: minmax(440px, 75dvh) auto; height: auto; }
    .maru-chat .maru-conversation { border-right: 0; }
  }
  @media (max-width: 420px) {
    .maru-chat .maru-entrance { width: min(75%, 260px); }
  }
  .maru-chat {
    --maru-accent: #188129;
    --maru-accent-selection: #e1fae0;
    --maru-accent-soft: #e1fae0;
    --maru-accent-hover: #cdeecb;
    --maru-accent-stroke: #188129;
    --maru-charcoal: #181c22;
  }
  .maru-chat .maru-layout {
    box-sizing: border-box;
    gap: clamp(12px, 1.4vw, 22px);
    padding: clamp(12px, 1.5vw, 24px);
    background: var(--maru-soft);
  }
  .maru-chat .maru-conversation, .maru-chat .maru-stage {
    min-width: 0;
    background: var(--maru-paper);
    border: 1px solid var(--maru-line);
    border-radius: 24px;
    box-shadow: 0 4px 18px rgb(42 40 38 / .035);
  }
  .maru-chat .maru-conversation {
    --maru-accent: var(--color-accent-ink); --maru-accent-selection: var(--color-accent-soft);
    --maru-accent-soft: var(--color-accent-soft); --maru-accent-hover: var(--color-surface-soft);
    --maru-accent-stroke: var(--color-accent);
  }
  .maru-chat .maru-stage {
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: auto minmax(260px, 1fr);
    padding: clamp(14px, 1.5vw, 22px);
    gap: 14px;
  }
  .maru-chat .maru-stage:has(.maru-saved-conditions) {
    grid-template-rows: auto minmax(220px, 1fr) minmax(170px, .85fr);
  }
  .maru-chat .maru-stage:has(.maru-result-detail) {
    grid-template-rows: auto minmax(240px, 1fr) minmax(200px, .9fr);
  }
  .maru-chat .maru-stage .maru-map-wrap, .maru-chat .maru-map-placeholder { border-radius: 16px; }
  .maru-stage-heading { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
  .maru-chat .maru-stage-heading h2 { font-size: clamp(18px, 1.5vw, 24px); letter-spacing: -.04em; }
  .maru-stage-heading strong { flex: none; font-size: 19px; }
  .maru-chat .maru-night-walk-toggle {
    border-color: var(--maru-accent-stroke); color: var(--maru-accent); font-weight: 700;
  }
  .maru-chat .maru-night-walk-toggle:hover:not(:disabled),
  .maru-chat .maru-night-walk-toggle[aria-expanded="true"] {
    background: var(--maru-accent-soft);
    border-color: var(--maru-accent-stroke);
    color: var(--maru-accent);
  }
  .maru-night-walk-panel .maru-detail-head { border-bottom: 0; }
  .maru-night-walk-panel .maru-detail-body { display: grid; align-content: start; gap: 8px; }
  .maru-night-walk-counts { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; margin: 0; }
  .maru-night-walk-counts > div { padding: 9px 10px; border-radius: 10px; background: var(--maru-accent-soft); }
  .maru-night-walk-counts dt { font-size: 13px; color: var(--maru-muted); }
  .maru-night-walk-counts dd { margin: 3px 0 0; font-size: 18px; font-weight: 800; color: var(--maru-accent); }
  .maru-night-walk-link { width: fit-content; font-weight: 700; }
  .maru-night-walk-panel summary { width: fit-content; cursor: pointer; font-size: 12px; }
  .maru-night-walk-panel details p { margin: 4px 0; }
  .maru-task-progress {
    flex: none; display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 7px 12px;
    padding: 15px var(--maru-chat-inset) 12px;
    color: var(--color-text);
  }
  .maru-task-avatar { grid-column: 1; grid-row: 1 / 3; align-self: center; width: 42px; height: 46px; object-fit: contain; }
  .maru-task-progress > :not(.maru-task-avatar) { grid-column: 2; }
  .maru-task-heading { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: 3px 12px; }
  .maru-task-heading h2 { margin: 0; font-size: clamp(18px, 1.55vw, 23px); line-height: 1.3; letter-spacing: -.035em; word-break: keep-all; }
  .maru-task-heading small { color: var(--color-text-muted); white-space: nowrap; font-size: 13px; }
  .maru-task-heading strong { color: var(--color-accent-ink); font-variant-numeric: tabular-nums; }
  .maru-task-progress progress {
    display: block; appearance: none; width: 100%; height: 6px; border: 0; border-radius: 4px;
    overflow: hidden; background: var(--color-border); color: var(--color-accent-ink);
  }
  .maru-task-progress progress::-webkit-progress-bar { background: var(--color-border); }
  .maru-task-progress progress::-webkit-progress-value { background: var(--color-accent-ink); border-radius: 4px; }
  .maru-task-progress progress::-moz-progress-bar { background: var(--color-accent-ink); border-radius: 4px; }
  .maru-task-progress summary { width: fit-content; padding: 4px 0; color: var(--color-text-secondary); cursor: pointer; font-size: 13px; }
  .maru-task-progress details > div { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 4px; }
  .maru-chat .maru-chat-thread { padding-block: clamp(16px, 2vw, 28px); }
  .maru-chat .maru-chat-bubble { max-width: 100%; box-sizing: border-box; padding: 14px 18px; background: var(--color-surface-soft); border-color: transparent; border-radius: 4px 18px 18px 18px; }
  .maru-chat .maru-chat-question { min-width: 0; }
  .maru-chat .maru-chat-question h2 { margin: 4px 0 6px; font-size: clamp(20px, 1.65vw, 26px); letter-spacing: -.035em; line-height: 1.4; text-wrap: pretty; }
  .maru-chat .maru-chat-user {
    box-sizing: border-box; padding: 10px 16px; max-width: min(85%, 56ch);
    background: color-mix(in srgb, var(--color-accent) 30%, var(--color-surface-soft));
    color: var(--color-text); border-radius: 16px 4px 16px 16px;
  }
  .maru-chat-user, .maru-chat-exchange > .maru-chat-bubble, .maru-live-reply, .maru-chat-question > .maru-chat-bubble {
    position: relative;
  }
  .maru-chat-user::before, .maru-chat-exchange > .maru-chat-bubble::before,
  .maru-live-reply::before, .maru-chat-question > .maru-chat-bubble::before {
    content: ""; position: absolute; top: 9px; right: 100%; width: 6px; height: 9px;
    background: inherit; clip-path: polygon(0 0, 100% 0, 100% 100%); pointer-events: none;
  }
  .maru-chat-user::before {
    right: auto; left: 100%; clip-path: polygon(0 0, 100% 0, 0 100%);
  }
  .maru-chat-exchange .maru-chat-bubble > p { color: var(--color-text); }
  .maru-turn-card {
    box-sizing: border-box; min-width: 0; display: grid; gap: 15px;
  }
  .maru-turn-card > .maru-choices:empty { display: none; }
  .maru-turn-card .maru-chat-question > strong { display: block; margin-block: 14px 6px; }
  .maru-chat .maru-choices { gap: 6px; }
  .maru-chat .maru-choices button, .maru-chat .maru-preference-grid button {
    border-radius: 16px; font-size: 14px; min-height: 36px;
  }
  .maru-chat .maru-chat-thread .maru-choices button { min-height: 44px; padding: 8px 14px; border-radius: 10px; font-size: 16px; line-height: 1.45; }
  .maru-chat .maru-choices button[aria-pressed="true"],
  .maru-chat .maru-housing-choice button[aria-pressed="true"],
  .maru-chat .maru-preference-grid button[aria-pressed="true"],
  .maru-chat .maru-facility-filters button[aria-pressed="true"] {
    background: var(--maru-accent-selection); border-color: var(--maru-accent); color: var(--maru-accent);
  }
  .maru-chat .maru-preference-grid button[aria-pressed="true"] small { color: inherit; }
  .maru-chat .maru-composer, .maru-chat .maru-chat-controls { background: var(--maru-paper); }
  .maru-chat .maru-composer-fields {
    padding: 4px 5px 4px 12px; border: 1px solid var(--maru-line); border-radius: 999px;
    align-items: center; gap: 5px;
  }
  .maru-chat .maru-composer input { border: 0; background: transparent; }
  .maru-chat .maru-composer input:focus-visible { outline: none; box-shadow: none; }
  .maru-chat .maru-composer-fields:focus-within { border-color: var(--color-accent); }
  @media (forced-colors: active) { .maru-chat .maru-composer-fields:focus-within { outline: 2px solid Highlight; } }
  .maru-chat .maru-result-detail .maru-primary {
    background: var(--maru-accent-soft); color: var(--maru-accent); border-color: var(--maru-accent); border-radius: 999px;
  }
  .maru-chat .maru-result-detail .maru-primary:hover:not(:disabled) {
    background: var(--maru-accent-hover); border-color: var(--maru-accent);
  }
  .maru-chat .maru-send-button {
    background: var(--color-cta-background); border-color: transparent; border-radius: 50%; color: #F1D38A;
  }
  .maru-chat .maru-send-button:hover:not(:disabled) { background: var(--color-cta-hover); border-color: transparent; }
  .maru-chat .maru-send-button:disabled { background: var(--color-primary); cursor: default; }
  .maru-chat .maru-chat-controls button { border-radius: 999px; }
  .maru-chat .maru-saved-conditions { border-radius: 16px; padding: 14px 16px; background: var(--color-surface-soft); }
  .maru-chat .maru-saved-conditions dl { display: block; margin: 10px 0 0; }
  .maru-chat .maru-saved-conditions dl div {
    display: flex; justify-content: space-between; align-items: start; gap: 12px; padding: 8px 0; border-bottom: 1px solid var(--maru-line);
  }
  .maru-chat .maru-saved-conditions dl div:last-child { border-bottom: 0; }
  .maru-chat .maru-saved-conditions dd { text-align: right; }
  .maru-chat .maru-map .maru-pin.chosen { background: var(--maru-accent-soft); border-color: var(--maru-charcoal); box-shadow: 0 0 0 2px var(--maru-accent); }
  .maru-chat .maru-map .maru-pin.chosen.excluded { background: var(--color-accent-soft); }
  .maru-chat .maru-result-summary { padding: 16px 0; border: 0; background: transparent; }
  .maru-result-leader { display: flex; align-items: center; gap: clamp(10px, 1.6vw, 22px); min-width: 0; }
  .maru-result-leader img { width: clamp(76px, 9vw, 135px); height: auto; flex: none; object-fit: contain; }
  .maru-chat .maru-result-leader h2 { font-size: clamp(21px, 2vw, 30px); letter-spacing: -.04em; overflow-wrap: anywhere; }
  .maru-result-leader h2 span { background: linear-gradient(transparent 68%, var(--maru-accent-soft) 68%); }
  .maru-chat .maru-result-score { background: var(--maru-accent-soft); color: var(--maru-accent); border: 1px solid var(--maru-accent); border-radius: 999px; }
  .maru-chat .maru-comparison-table { border: 0; border-radius: 12px; }
  .maru-chat .maru-comparison-table th, .maru-chat .maru-comparison-table td { padding-block: 11px; }
  .maru-chat .maru-comparison-table tbody tr[data-selected="true"] { background: var(--maru-accent-soft); }
  .maru-chat .maru-comparison-table tbody tr[data-rank="1"] .maru-rank-tag { background: var(--maru-accent-soft); color: var(--maru-accent); border: 1px solid var(--maru-accent); }
  .maru-chat .maru-rank-tag { padding: 3px 7px; background: var(--color-surface-soft); border-radius: 999px; }
  .maru-score-bar { display: grid; grid-template-columns: minmax(0, 1fr) minmax(33px, max-content); gap: 7px; align-items: center; }
  .maru-score-track { height: 10px; overflow: hidden; background: #e9e8e5; border-radius: 999px; }
  .maru-score-fill { display: block; height: 100%; background: #92908b; border-radius: inherit; }
  .maru-score-bar[data-rank="1"] .maru-score-fill { background: var(--maru-accent); box-shadow: inset 0 0 0 1px var(--maru-accent-stroke); }
  .maru-score-bar[data-rank="2"] .maru-score-fill { background: #383633; }
  .maru-score-bar[data-rank="3"] .maru-score-fill { background: #77746e; }
  .maru-score-bar[data-rank="4"] .maru-score-fill { background: #99968f; }
  .maru-score-bar strong { white-space: nowrap; text-align: right; font-variant-numeric: tabular-nums; }
  .maru-score-missing { font-size: 12px; color: var(--maru-muted); }
  .maru-chat .maru-preference-score-panel { padding: 16px 0 0; border: 0; border-top: 1px solid var(--maru-line); border-radius: 0; background: transparent; }
  .maru-chat .maru-preference-score-panel .maru-comparison-table { min-width: 0; }
  .maru-chat .maru-preference-score-panel .maru-comparison-table th:first-child { width: 27%; }
  .maru-chat .maru-preference-score-panel .maru-comparison-table th:last-child { width: auto; text-align: left; }
  .maru-chat .maru-preference-score-panel .maru-comparison-table td { white-space: normal; text-align: left; }
  .maru-chat .maru-preference-score-panel .maru-comparison-table .maru-preference-weight { width: 7em; text-align: center; white-space: nowrap; }
  .maru-score-series { display: grid; gap: 7px; padding: 0; margin: 0; list-style: none; }
  .maru-score-series li { display: grid; grid-template-columns: minmax(56px, 28%) minmax(0, 1fr); gap: 4px 10px; align-items: center; }
  .maru-score-series-name { color: var(--maru-muted); font-size: 12px; overflow-wrap: anywhere; }
  .maru-score-series small { grid-column: 2; line-height: 1.3; }
  .maru-chat .maru-preference-edit-panel { border-top: 1px solid var(--maru-line); margin-top: 6px; }
  .maru-chat .maru-result-detail { border: 0; border-radius: 0; background: var(--maru-paper); }
  .maru-chat .maru-result-detail .maru-detail-head { padding-inline: 0; }
  .maru-chat .maru-result-detail .maru-detail-body { padding-inline: 0; }
  .maru-chat .maru-results-layout .maru-chat-thread { padding-top: 16px; }
  .maru-chat .maru-results-layout .maru-chat-current { gap: 8px; }
  .maru-chat .maru-results-layout .maru-result-summary { padding-block: 8px; }
  .maru-result-leader img { width: clamp(70px, 6vw, 100px); }
  .maru-chat .maru-results-layout .maru-comparison-table th,
  .maru-chat .maru-results-layout .maru-comparison-table td { padding-block: 7px; }
  .maru-chat .maru-results-layout .maru-preference-score-panel { margin-top: 10px; padding-top: 10px; }
  .maru-chat .maru-results-layout .maru-preference-score-panel h3 { margin-bottom: 8px; }
  .maru-score-series { gap: 4px; }
  .maru-score-series li { min-height: 17px; }
  .maru-score-series .maru-score-track { height: 8px; }
  .maru-analysis-container > .maru-chat:has(.maru-layout) { flex: 1; min-height: 0; overflow: auto; scrollbar-width: none; }
  .maru-chat .maru-layout { padding: clamp(12px, 1vw, 20px); gap: clamp(12px, 1.2vw, 24px); }
  .maru-chat .maru-conversation, .maru-chat .maru-stage { border-radius: 18px; }
  .maru-chat .maru-conversation { --maru-chat-width: 100%; --maru-chat-inset: 20px; }
  @media (min-width: 801px) {
    .maru-analysis-container .maru-chat .maru-layout { height: 100%; min-height: 0; grid-template-columns: minmax(0, 1.12fr) minmax(0, 1fr); grid-template-rows: minmax(0, 1fr); }
    .maru-chat .maru-stage { overflow-y: auto; scrollbar-width: none; }
    .maru-chat .maru-stage:has(.maru-saved-conditions) { grid-template-rows: auto clamp(250px, 42dvh, 640px) auto; }

    .maru-chat .maru-results-layout .maru-stage { grid-template-rows: auto minmax(260px, 1fr); }
    .maru-chat .maru-results-layout .maru-stage:has(.maru-result-detail) { grid-template-rows: auto minmax(260px, 1fr) minmax(200px, .9fr); }
  }
  @media (max-width: 820px) {
    .maru-chat .maru-stage:has(.maru-result-detail), .maru-chat .maru-stage:has(.maru-saved-conditions) { grid-template-rows: auto 285px auto; }
  }
  @media (max-width: 560px) {
    .maru-chat .maru-turn-card .maru-choices:has(> button:nth-of-type(2)) {
      display: grid; grid-template-columns: repeat(2, minmax(0, 1fr));
    }
  }
  @media (prefers-reduced-motion: no-preference) {
    .maru-chat .maru-door { animation: maru-open-door 620ms ease-out both; }
    .maru-chat .maru-entrance img { animation: maru-step-in 640ms 250ms cubic-bezier(.2, .72, .2, 1) both; }
    .maru-chat .maru-welcome-copy { animation: maru-chat-in 320ms 740ms ease-out both; }
    .maru-welcome-copy p { animation: maru-chat-in 340ms 1060ms ease-out both; }
    .maru-welcome-copy p + p { animation-delay: 1450ms; }
    .maru-welcome-copy .cta-button { animation: maru-chat-in 300ms 1810ms ease-out both; }
    .maru-chat-opening .maru-chat-bubble { animation: maru-chat-in 300ms ease-out both; }
    .maru-chat-opening .maru-chat-bubble + .maru-chat-bubble { animation-delay: 220ms; }
    .maru-chat .maru-chat-exchange > .maru-chat-bubble { animation: none; }
    .maru-chat .maru-chat-exchange:last-child > .maru-chat-user,
    .maru-chat-prompt { animation: maru-chat-in 200ms ease-out both; }
    .maru-chat .maru-chat-exchange:last-child > .maru-chat-bubble,
    .maru-chat .maru-live-reply { animation: maru-chat-in 250ms 125ms ease-out both; }
    .maru-chat .maru-chat-question { animation: maru-chat-in 260ms ease-out both; }
    .maru-typing i { animation: maru-typing-bounce 900ms ease-in-out infinite; }
    .maru-typing i:nth-child(2) { animation-delay: 120ms; }
    .maru-typing i:nth-child(3) { animation-delay: 240ms; }
  }
  @keyframes maru-open-door { from { transform: perspective(700px) rotateY(0); } to { transform: perspective(700px) rotateY(-68deg); } }
  @keyframes maru-step-in {
    from { opacity: 0; transform: translate(-19%, 8%) scale(.83); }
    to { opacity: 1; transform: none; }
  }
  @keyframes maru-chat-in { from { opacity: 0; transform: translateY(9px); } to { opacity: 1; transform: none; } }
  @keyframes maru-typing-bounce { 0%, 70%, 100% { transform: translateY(0); opacity: .5; } 35% { transform: translateY(-4px); opacity: 1; } }
`;

function maruAcknowledgement(index, answer, lease, rankedCards) {
  switch (index) {
    case step.city:
      return `근무지는 ${answer?.workplaceName ?? centumWorkplace.name}이군요. 그곳까지 출퇴근하기 편한 동네를 찾아볼게요.`;
    case step.mode:
      if (answer === "버스+지하철" || answer === "대중교통") {
        return "버스와 지하철을 모두 이용할 수 있으시군요. 이용 가능한 경로를 함께 살펴볼게요.";
      }
      return `${answer === "지하철" ? "지하철로" : answer + "로"} 출근하시는군요. 그 교통수단으로 갈 수 있는 경로를 확인할게요.`;
    case step.range:
      return answer.unit === "분"
        ? `편도 ${answer.value}분까지 괜찮으시군요. 그 시간 안에 갈 수 있는 동네를 살펴볼게요.`
        : `직선거리 ${answer.value}km 이내로 생각하고 계시는군요. 그 범위에서 동네를 살펴볼게요.`;
    case step.lease:
      return `${answer}로 알아보고 계시는군요. 그 계약 유형의 시세를 확인할게요.`;
    case step.building:
    case step.room:
      if (answer === noPreference) return "이 조건은 상관없으시군요. 선택지를 넓게 열어둘게요.";
      return index === step.building
        ? `${answer} 유형으로 찾아볼게요. 매물을 볼 때도 이 조건을 가져갈게요.`
        : `${answer}을 보고 계시는군요. 매물 목록에서 같은 방 구조를 찾아볼게요.`;
    case step.budget:
      return `${lease === "월세" ? "월세는" : "전세 보증금은"} ${money(answer)}까지 가능하시군요.`;
    case step.deposit:
      return `보증금은 ${money(answer)}까지로 기억할게요.`;
    case monthlyCostStep:
      return "한 달에 최대 " + displayAnswer(index, answer) + "까지로 기억할게요.";
    case step.environment:
      return rankedCards.length
        ? `생활환경은 ‘${rankedCards[0].label}’에 우선순위를 두셨군요. 알려주신 순서와 세부 기준으로 동네를 비교할게요.`
        : "생활환경은 따로 고르지 않으셨군요. 비교할 수 있는 조건으로 동네를 살펴볼게요.";
    default:
      return "";
  }
}

const transportModes = {
  "자차": "CAR", "버스": "BUS_ONLY", "지하철": "SUBWAY_ONLY",
  "버스+지하철": "TRANSIT", "대중교통": "TRANSIT",
};

const combinedTransitInput = /^(?:버스\s*(?:\+|랑|하고|와|및)\s*지하철|지하철\s*(?:\+|이랑|하고|과|및)\s*버스)(?:을|를)?(?:\s*(?:둘\s*다|같이|함께))?(?:\s*(?:타요|탑니다|이용해요|이용합니다))?[.!]?$/;

const commuteModeLabels = {
  CAR: "자차", BUS_ONLY: "버스", SUBWAY_ONLY: "지하철", TRANSIT: "대중교통",
};

const plainCommuteDuration = /^(?:편도\s*)?(?:\d{1,2}\s*시간(?:\s*[0-5]?\d\s*분)?|\d{1,3}\s*분)\s*(?:이내|까지|정도|이하)?$/;

function parseCombinedCommute(message, city) {
  const normalized = message.trim().replace(/^지하철\s*(?:이랑|과|하고|\+)\s*버스/, "버스+지하철");
  const match = normalized.match(
    /^(자차|자동차|차|버스(?:\s*(?:랑|와|하고|\+)\s*지하철)?|지하철|대중교통)(?:으로|로| 타고)?\s+(?:편도\s*)?(\d{1,2}\s*시간(?:\s*\d{1,2}\s*분)?|\d{1,3}\s*분)(?:\s*(?:이내|안에|까지|정도|이하면|이면))?(?:\s*(?:괜찮아요|좋아요|돼요|원해요|걸려요))?[.!]?$/,
  );
  if (!match) return null;
  const mode = /^버스.*지하철$/.test(match[1]) ? "버스+지하철"
    : ["자동차", "차"].includes(match[1]) ? "자차" : match[1];
  const range = addAnswer([city], match[2])?.[step.range];
  return range?.unit === "분" && range.value <= 180 ? { mode, range } : null;
}

function parseHousingConfirmation(message, housing) {
  if (/^(?:네[,.]?\s*)?(?:그대로(?:\s*(?:해|할게요|해줘|해주세요|진행해줘|진행해요|쓸게요))?|그렇게\s*(?:해|해줘|해요|해주세요)|이 조건으로 계속)[.!]?$/.test(message)) {
    return {};
  }
  const match = message.match(/^(보증금|월세)(?:만|을|를)?\s*(\d{1,3}(?:,\d{3})+|\d+)\s*만\s*원(?:으로|로)?\s*(낮춰|올려|줄여|높여|바꿔|해)(?:\s*(?:줘|주세요))?[.!]?$/);
  if (!match) return null;
  const next = toWon(Number(match[2].replaceAll(",", "")));
  const key = match[1] === "보증금" ? "depositWon" : "monthlyRentWon";
  if (!Number.isSafeInteger(next) || next <= 0 || housing[key] == null
      || (key === "monthlyRentWon" && next >= 10_000_000)
      || (/낮춰|줄여/.test(match[3]) && next > housing[key])
      || (/올려|높여/.test(match[3]) && next < housing[key])) return null;
  return { [key]: next };
}

function parseCommuteSuggestion(payload) {
  const { transportMode, maxCommuteMinutes } = payload ?? {};
  if (transportMode != null && !Object.hasOwn(commuteModeLabels, transportMode)) return null;
  if (maxCommuteMinutes != null && (!Number.isInteger(maxCommuteMinutes)
      || maxCommuteMinutes < 1 || maxCommuteMinutes > 180)) return null;
  const mode = commuteModeLabels[transportMode] ?? null;
  const range = maxCommuteMinutes == null ? null : { value: maxCommuteMinutes, unit: "분" };
  return mode || range ? { mode, range } : null;
}

function coordinatorCommuteOptions(mode, range) {
  return {
    transportMode: transportModes[mode],
    maxCommuteMinutes: range?.unit === "분" ? Math.ceil(range.value) : undefined,
    maxStraightLineDistanceMeters: range?.unit === "km" ? Math.round(range.value * 1000) : undefined,
  };
}

function commuteAnswers(city, range, mode) {
  if (!mode) return [city, range];
  return range ? [city, range, mode, null] : [city, null, mode];
}

const preferenceContextQuestions = {
  STATION_ACCESS: {
    title: "자주 타는 지하철 노선이 있나요?",
    choices: { "부산 2호선": "BUSAN_LINE_2", "동해선": "DONGHAE_LINE", "노선 상관없어요": "ANY_RAIL_LINE" },
    placeholder: "예: 부산 1호선을 자주 타요",
  },
  PARK: {
    title: "공원을 어떤 활동에 이용하고 싶으세요?",
    choices: { "퇴근 후 가볍게 산책": "SHORT_WALK_AFTER_WORK", "러닝": "SHORT_WALK_AFTER_WORK", "반려견과 산책": "DOG_WALK" },
    placeholder: "예: 퇴근하고 30분쯤 산책하고 싶어요",
  },
  CLINIC: {
    title: "집 근처에 어떤 병원이나 의원이 있으면 좋겠어요?",
    choices: { "동네 의원이면 돼요": "GENERAL_CLINIC", "내과": "INTERNAL_MEDICINE", "치과": "DENTISTRY" },
    placeholder: "예: 이비인후과에 자주 가요",
  },
  CONVENIENCE_STORE: {
    title: "편의점은 언제 이용하기 편하면 좋겠어요?",
    choices: { "집에서 바로 갈 수 있게": "CONVENIENCE_STORE_NEAR_HOME", "퇴근길에 들르기 편하게": "CONVENIENCE_STORE_ON_COMMUTE" },
    placeholder: "예: 퇴근하면서 들르고 싶어요",
    skipWalkingFor: "CONVENIENCE_STORE_ON_COMMUTE",
  },
  PHARMACY: {
    title: "약국은 언제 이용하기 편하면 좋겠어요?",
    choices: {
      "집에서 바로 갈 수 있게": "PHARMACY_NEAR_HOME",
      "퇴근길에 들르기 편하게": "PHARMACY_ON_COMMUTE",
      "주말에 이용하기 편하게": "PHARMACY_OPEN_WEEKENDS",
    },
    placeholder: "예: 주말에도 문을 여는 약국이 필요해요",
    skipWalkingFor: "PHARMACY_ON_COMMUTE",
  },
  QUIET_AT_NIGHT: {
    title: "밤에 어떤 소음이 가장 신경 쓰이세요?",
    choices: { "큰길 차량 소리": "ROAD_TRAFFIC_NOISE", "늦게까지 붐비는 상권": "NIGHTLIFE_NOISE", "둘 다": "BOTH_NOISE_SOURCES" },
    placeholder: "예: 밤에 오토바이 소리가 신경 쓰여요",
  },
  NIGHT_WALK: {
    title: "밤에 걸을 때 어떤 점이 가장 중요해요?",
    choices: { "밝은 골목": "STREET_LIGHTING", "CCTV가 있는 길": "CCTV", "사람이 다니는 큰길": "BUSY_MAIN_STREETS" },
    placeholder: "예: 집까지 가는 길에 보안등이 있으면 좋겠어요",
  },
  AIR_QUALITY: {
    title: "어떤 대기질 정보가 가장 궁금하세요?",
    choices: { "초미세먼지": "PM2_5", "미세먼지": "PM10", "둘 다": "BOTH_PARTICULATE_MEASURES" },
    placeholder: "예: 초미세먼지가 높은 날이 얼마나 잦은지 궁금해요",
  },
};

// 동네 기준점 주변 검색만으로는 확인할 수 없는 맥락입니다. 백엔드도 이 맥락이면 해당 시설을 점수에서 뺍니다.
const unscoredContexts = new Set([
  "CONVENIENCE_STORE_ON_COMMUTE", "PHARMACY_ON_COMMUTE", "PHARMACY_OPEN_WEEKENDS", "LONG_WEEKEND_WALK", "DOG_WALK",
]);

// 백엔드 NeighborhoodRanker.DEFAULT_TARGET_MINUTES와 같은 값입니다. 도보 목표를 건너뛰면 이 값으로 비교합니다.
const defaultWalkTargets = { CONVENIENCE_STORE: 5, PHARMACY: 5, LIBRARY: 15, CULTURAL_FACILITY: 15 };
const defaultWalkTarget = key => defaultWalkTargets[key] ?? 10;

function unscoredContextChoice(cardId, label) {
  return unscoredContexts.has(preferenceContextQuestions[cardId]?.choices?.[label]);
}

function preferenceContextCode(id, answer) {
  if (!answer || !Object.hasOwn(preferenceContextQuestions, id)) return null;
  const { choices } = preferenceContextQuestions[id];
  const label = answer.trim().replace(/\s+/g, " ").replace(/[.!?]+$/, "");
  if (Object.hasOwn(choices, label)) return choices[label];
  if (id === "PARK" && label === "주말에 길게 걷기") return "LONG_WEEKEND_WALK";
  // Match only unambiguous standalone answers. Keep other text as a conversation note.
  if (id === "STATION_ACCESS") {
    if (/^(?:부산\s*)?1\s*호선(?:을?\s+자주 타요)?$/.test(label)) return "BUSAN_LINE_1";
    if (/^(?:부산\s*)?2\s*호선(?:을?\s+자주 타요)?$/.test(label)) return "BUSAN_LINE_2";
  }
  if (id === "CLINIC" && /^이비인후과(?:에\s+자주 가요)?$/.test(label)) return "OTOLARYNGOLOGY";
  if (id === "CONVENIENCE_STORE" && label === "퇴근하면서 들르고 싶어요") return "CONVENIENCE_STORE_ON_COMMUTE";
  if (id === "PHARMACY" && label === "주말에도 문을 여는 약국이 필요해요") return "PHARMACY_OPEN_WEEKENDS";
  return null;
}

function parseBusRouteNumber(answer) {
  const text = answer?.trim().replace(/\s+/g, "");
  const match = text?.match(/^(?:부산)?([0-9]{1,4}(?:-[0-9]{1,2})?)(?:번)?(\(심야\)|심야)?(?:번)?(?:버스)?[.!?]?$/);
  return match ? match[1] + (match[2] ? "(심야)" : "") : null;
}

function parseWalkingMinutes(text, standalone = false) {
  const candidate = standalone
    ? text.match(/^(?:(?:도보|걸어서)\s*)?([1-9]\d{0,2})\s*분(?:\s*(?:이내|까지|정도|이하|안(?:에)?|이면\s*(?:좋아요|돼요|괜찮아요)))?[.!]?$/)
    : null;
  if (candidate) return Number(candidate[1]);
  const matches = [...text.matchAll(/(?:도보(?:로)?|걸어서)\s*([1-9]\d{0,2})\s*분(?!\d|\s*~|\s*에서)/g)];
  if (matches.length !== 1 || /\d+\s*(?:~|에서|또는|이나|혹은|-)\s*\d+\s*분/.test(text)) return null;
  return Number(matches[0][1]);
}

function knownPreferenceDetails(card, raw = "") {
  const text = raw?.trim() ?? "";
  const key = measuredPreference(card);
  const maxWalkMinutes = /말고|빼고|아니|제외|싫/.test(text) ? null : parseWalkingMinutes(text, true);
  let contextAnswer = null;
  if (key === "BUS_STOP") {
    contextAnswer = parseBusRouteNumber(text);
    if (!contextAnswer && !/말고|빼고|아니|제외/.test(text)) {
      const routes = [...text.matchAll(/(?<![\d-])(\d{1,4}(?:-\d{1,2})?)\s*번(?:\s*(?:\(심야\)|심야))?/g)];
      if (routes.length === 1) contextAnswer = routes[0][1] + (routes[0][0].includes("심야") ? "(심야)" : "");
    }
  } else if (preferenceContextCode(card.id, text)) {
    contextAnswer = text;
  } else if (!/말고|빼고|아니|제외/.test(text)) {
    if (key === "STATION_ACCESS") {
      const lines = [...text.matchAll(/(?:부산\s*)?(\d{1,2})\s*호선|동해선/g)];
      if (lines.length === 1 && (!lines[0][1] || ["1", "2"].includes(lines[0][1]))) contextAnswer = lines[0][1] ? "부산 " + lines[0][1] + "호선" : "동해선";
    } else if (key === "CLINIC") {
      const types = [...text.matchAll(/내과|치과|이비인후과/g)];
      if (types.length === 1) contextAnswer = types[0][0];
    }
  }
  if (!contextAnswer && maxWalkMinutes != null && !/말고|빼고|아니|제외|싫/.test(text)) {
    contextAnswer = text.split(/[,·]|\s+(?=(?:도보(?:로)?|걸어서)\s*\d+\s*분)/)
      .map(part => part.trim()).find(part => preferenceContextCode(card.id, part)) ?? null;
  }
  return { id: card.id, contextAnswer, maxWalkMinutes, note: text || null };
}

function prefilledPreference(card) {
  const existing = knownPreferenceDetails(card, card.detail);
  const context = preferenceContextCode(card.id, existing.contextAnswer);
  if (unscoredContexts.has(context)) return { ...existing, maxWalkMinutes: null };
  if (existing.maxWalkMinutes == null) return null;
  const hasUnresolvedContext = (measuredPreference(card) === "BUS_STOP" && /번|노선/.test(card.detail ?? ""))
    || (measuredPreference(card) === "STATION_ACCESS" && /호선|동해선|노선/.test(card.detail ?? ""));
  return hasUnresolvedContext && !existing.contextAnswer ? null : existing;
}

function preferenceFollowupQuestion(card, pendingContext, supportsBusanRoutes, initialAnalysis) {
  const existing = knownPreferenceDetails(card, card.detail);
  if (!initialAnalysis && measuredPreference(card) === "CONVENIENCE_STORE" && !pendingContext) {
    const minutes = defaultWalkTarget("CONVENIENCE_STORE");
    return {
      kind: "defaultWalking",
      title: `편의점은 집에서 걸어서 ${minutes}분 이내로 볼게요.`,
      description: "원하는 도보 한도가 있으면 시간을 바꿀 수 있어요.",
      minutes,
    };
  }
  if (rankingPreference(card) === "GREEN_SURROUNDINGS") {
    return {
      kind: "criteriaNotice",
      title: "집 주변의 녹지 비율을 비교할게요.",
      description: "자료가 있는 동네는 주거지 표본 주변 300m에서 나무와 풀밭이 차지하는 비율을 확인해요.",
    };
  }
  if (supportsBusanRoutes && !pendingContext && measuredPreference(card) === "BUS_STOP" && !existing.contextAnswer
      && (!initialAnalysis || /번|노선/.test(card.detail ?? ""))) {
    return {
      kind: "context",
      title: "자주 타는 버스가 있나요? 노선 번호를 적어주세요.",
      placeholder: "예: 1003번, 115-1번, 1003번 심야",
    };
  }
  if ((supportsBusanRoutes || card.id !== "STATION_ACCESS") && card.id !== "PARK"
      && !pendingContext && !existing.contextAnswer && !card.custom && preferenceContextQuestions[card.id]
      && (!initialAnalysis || (card.id === "STATION_ACCESS" && /호선|동해선|노선/.test(card.detail ?? "")))) {
    const config = preferenceContextQuestions[card.id];
    return { ...config, choices: Object.keys(config.choices), kind: "context" };
  }
  if (!measuredPreference(card)) {
    return { kind: "context", title: "‘" + card.label + "’에 대해 바라는 조건을 알려주세요.",
      placeholder: "원하는 조건을 적어주세요" };
  }
  return {
    kind: "walking",
    title: (card.id === "PARK" ? "공원이나 산책로" : card.label) + "까지 집에서 걸어서 최대 몇 분까지 괜찮으세요?",
    ...(card.id === "PARK" && { description: "등록된 공원과 산책로 위치까지의 최대 도보시간을 정해주세요." }),
    choices: ["5분 이내", "10분 이내", "15분 이내"],
    placeholder: "예: 도보 10분 이내",
  };
}

const commuteReplyMessages = {
  loading: "마루가 답변을 확인하고 있어요…",
  "login-required": "자유 입력을 해석하려면 로그인이 필요해요. 아래 선택지로도 계속할 수 있어요.",
  "rate-limited": "요청이 많아요. 잠시 후 다시 시도하거나 아래 선택지를 골라주세요.",
  error: "답변을 불러오지 못했어요. 잠시 후 다시 시도하거나 아래 선택지를 골라주세요.",
};

// The saved profile can contain multiple room layouts, so confirm which one to reuse.
function savedHousingReview(conditions, chosenRoom) {
  if (!conditions) return null;
  const { dealType, roomTypes: rooms, depositBudget, rentBudget } = conditions;
  const monthly = dealType === "월세";
  const items = [
    dealType && ["계약 유형", dealType],
    rooms.length > 0 && ["방 구조", rooms.join(" · ")],
    depositBudget !== null && ["보증금 한도", money(depositBudget)],
    monthly && rentBudget !== null && ["월세 한도", money(rentBudget)],
  ].filter(Boolean);
  if (!items.length) return null;

  const validDeposit = Number.isSafeInteger(toWon(depositBudget)) && depositBudget !== null
    && (monthly ? depositBudget >= 0 : depositBudget > 0);
  const validRent = !monthly || (rentBudget > 0 && rentBudget < 1000 && Number.isSafeInteger(toWon(rentBudget)));
  const roomChoices = rooms.length > 1 ? rooms.filter(room => Boolean(roomTypes[room])) : [];
  const room = rooms.length === 1 ? rooms[0] : roomChoices.includes(chosenRoom) ? chosenRoom : null;
  const issue = !dealType ? "계약 유형" : !validDeposit || !validRent ? "예산" : !rooms.length ? "방 구조" : null;
  const confirmed = !issue && room && supportedRoom(room)
    ? [dealType, room, monthly ? rentBudget : depositBudget, monthly ? depositBudget : null]
    : null;

  return { items, confirmed, roomChoices, room, issue };
}

export default function AiRecommendationPage({ flow, onFlowChange, onBack, onSaveNeighborhood, onFindListings,
  startInConversation = false, demoScenario, agentRequest }) {
  const {
    started = startInConversation, savedAnswers: storedAnswers = emptyAnswers, reviewIndex = null,
    selected = null, showConditions = false, focus = false, monthlyCostLimitWon = null, monthlyCostSkipped = false,
    customEnvironmentPreferences = emptyAnswers, environmentPreferenceOrder: storedOrder = emptyAnswers,
    environmentPreferenceDetails: storedDetails = emptyAnswers, environmentFollowup = null, aiCommuteInputs = {}, housingAiReply = null,
  } = flow ?? {};
  const environmentPreferenceOrder = useMemo(() => mergeParkCards(storedOrder), [storedOrder]);
  const environmentPreferenceDetails = useMemo(() => storedDetails.filter(detail => detail.id !== "RUNNING_ROUTE"), [storedDetails]);
  const savedAnswers = useMemo(() => {
    const preferences = storedAnswers[step.environment];
    if (!Array.isArray(preferences) || !storedOrder.some(card => card.id === "RUNNING_ROUTE") && !preferences.includes("RUNNING_ROUTE")) return storedAnswers;
    const merged = [...new Set([...preferences.map(key => key === "RUNNING_ROUTE" ? "PARK" : key), "PARK"])];
    return storedAnswers.map((answer, index) => index === step.environment ? merged : answer);
  }, [storedAnswers, storedOrder]);
  const conversationRef = useRef(null);
  const currentTurnRef = useRef(null);
  const preferencePanelRef = useRef(null);
  const preferenceExchangeRef = useRef(null);
  const lastScrolledPreference = useRef(null);
  const liveReplyRef = useRef(null);
  const [preferencePicking, setPreferencePicking] = useState(false);
  const [preferenceMessage, setPreferenceMessage] = useState("");
  const [minutesTarget, setMinutesTarget] = useState(null);
  const [sentAnswers, setSentAnswers] = useState({});
  const [preferenceMessages, setPreferenceMessages] = useState([]);
  const [followupPrompt, setFollowupPrompt] = useState("");
  const commuteRequest = useRef(null);
  const centumOnly = !demoScenario;
  const questionOrder = centumOnly ? maruQuestionOrder : demoQuestionOrder;
  const answers = useMemo(() => {
    if (reviewIndex === null) return savedAnswers;
    if (centumOnly && reviewIndex === step.mode) return savedAnswers.slice(0, step.range);
    if (centumOnly && reviewIndex === step.range && savedAnswers[step.mode]) {
      return [savedAnswers[step.city], null, savedAnswers[step.mode]];
    }
    return savedAnswers.slice(0, reviewIndex === monthlyCostStep ? step.environment : reviewIndex);
  }, [centumOnly, reviewIndex, savedAnswers]);
  const [input, setInput] = useState(agentRequest?.workplace || "");
  const [commuteDraft, setCommuteDraft] = useState({});
  const [nightWalkOpen, setNightWalkOpen] = useState(false);
  const [error, setError] = useState("");
  const [commuteReply, setCommuteReply] = useState(null);
  const [selectedPreferences, setSelectedPreferences] = useState([]);
  const [showHousingListingChoices, setShowHousingListingChoices] = useState(false);
  const [customPreferenceCards, setCustomPreferenceCards] = useState([]);
  const [preferencePhase, setPreferencePhase] = useState("groups");
  const [selectedGroupIds, setSelectedGroupIds] = useState([]);
  const [preferenceGroupIndex, setPreferenceGroupIndex] = useState(0);
  const [preferenceNotes, setPreferenceNotes] = useState({});
  const [preferenceNoteTarget, setPreferenceNoteTarget] = useState("");
  const [preferenceOrder, setPreferenceOrder] = useState([]);
  const [preferenceSuggestion, setPreferenceSuggestion] = useState(null);
  const [preferenceSuggestionError, setPreferenceSuggestionError] = useState("");
  const preferenceRequest = useRef(null);
  const [savedConditions, setSavedConditions] = useState(loadMoveConditions);
  useEffect(() => {
    const readConditions = () => setSavedConditions(loadMoveConditions());
    const unsubscribe = subscribeMoveConditions(readConditions);
    readConditions();
    return unsubscribe;
  }, []);
  const [searchOutsideSavedRegion, setSearchOutsideSavedRegion] = useState(false);
  const savedWorkRegion = savedConditions?.workRegion;
  const savedWorkplace = formatRegionShort(savedWorkRegion);
  const workplaceSearchRegion = searchOutsideSavedRegion ? "" : savedWorkplace;
  const [workplaceTurns, setWorkplaceTurns] = useState([]);
  const workplaceTurn = workplaceTurns.at(-1);
  const workplaceOptions = workplaceTurn?.options ?? emptyAnswers;
  const searchingWorkplace = Boolean(workplaceTurn && !workplaceTurn.reply);
  const workplaceTurnRef = useRef(null);
  const [searchProvinces, setSearchProvinces] = useState({});
  const [searchAreaCode, setSearchAreaCode] = useState(savedAnswers[step.city]?.searchAreaCode ?? "ALL");
  const [districtResponse, setDistrictResponse] = useState(null);
  const searchProvinceCode = searchAreaCode === "ALL" ? "ALL" : searchAreaCode.slice(0, 2);
  const currentDistrictResponse = districtResponse?.provinceCode === searchProvinceCode ? districtResponse : null;
  const searchDistricts = currentDistrictResponse?.districts ?? {};
  const searchProvinceName = searchProvinces[searchProvinceCode];
  const searchDistrictName = searchDistricts[searchAreaCode];
  const searchAreaLabel = searchAreaCode === "ALL" ? "지역 제한 없음"
    : searchAreaCode.length === 5
      ? searchDistrictName ? [searchProvinceName, searchDistrictName].filter(Boolean).join(" ") : "이전에 선택한 시·군·구"
      : searchProvinceName ?? "이전에 선택한 시·도";
  useEffect(() => {
    if (!started || !centumOnly) return;
    const controller = new AbortController();
    fetch("/api/recommendations/neighborhoods/areas", { signal: controller.signal })
      .then(response => { if (response.ok) return response.json(); return {}; })
      .then(provinces => { if (!controller.signal.aborted) setSearchProvinces(provinces); })
      .catch(() => {});
    return () => controller.abort();
  }, [started, centumOnly]);
  useEffect(() => {
    if (!started || !centumOnly || searchProvinceCode === "ALL") return;
    const controller = new AbortController();
    fetch("/api/recommendations/neighborhoods/areas?" + new URLSearchParams({ provinceCode: searchProvinceCode }),
      { signal: controller.signal })
      .then(response => {
        if (!response.ok) throw new Error("District lookup failed");
        return response.json();
      })
      .then(districts => {
        if (!controller.signal.aborted) setDistrictResponse({ provinceCode: searchProvinceCode, districts });
      })
      .catch(() => {
        if (!controller.signal.aborted) setDistrictResponse({ provinceCode: searchProvinceCode, failed: true });
      });
    return () => controller.abort();
  }, [started, centumOnly, searchProvinceCode]);
  const workplaceSearch = useRef(0);
  useEffect(() => () => { workplaceSearch.current += 1; }, []);
  const [city, range, mode, , type] = answers;
  const [commuteSelection, setCommuteSelection] = useState(null);
  const selectedCommute = commuteSelection?.city === city ? commuteSelection : null;
  const selectedMode = selectedCommute?.mode ?? mode ?? agentRequest?.commute_mode;
  const selectedRange = selectedCommute?.range ?? range ?? (agentRequest?.commute_minutes ? { value: agentRequest.commute_minutes, unit: "분" } : null);
  const commute = coordinatorCommuteOptions(selectedMode, selectedRange);
  const [coordinatorContinued, setCoordinatorContinued] = useState(() => storedAnswers[step.lease] != null);
  const answersComplete = answers.length === totalSteps && (!centumOnly || answers[step.building] != null);
  const done = answersComplete && (!centumOnly || coordinatorContinued);
  const coordinatorResult = useCoordinatorCommute({
    enabled: started && centumOnly && Boolean(city), city, autoStart: !done,
    commute,
  });
  const coordinator = useMemo(() => {
    const region = agentRequest?.region?.trim();
    if (!region || !coordinatorResult.rows?.length) return coordinatorResult;
    const parts = region.split(/\s+/);
    return { ...coordinatorResult, rows: coordinatorResult.rows.filter(row =>
      parts.every(part => row.name.includes(part) || row.name.includes(part.replace(/특별시$|광역시$|특별자치도$/, "")))) };
  }, [agentRequest?.region, coordinatorResult]);
  const syncedCoordinatorReply = useRef(null);
  useEffect(() => {
    if (!centumOnly || !city || !coordinator.conditions || !["ready", "needs_input", "waiting", "ok"].includes(coordinator.status)) return;
    if (syncedCoordinatorReply.current === coordinator.reply) return;
    syncedCoordinatorReply.current = coordinator.reply;
    const restored = coordinator.lastDecision === "cancel" && coordinator.reply?.status === "ok";
    const serverMode = commuteModeLabels[coordinator.conditions.transport_mode];
    const nextMode = restored ? serverMode : selectedMode ?? serverMode ?? null;
    const minutes = coordinator.conditions.max_commute_minutes;
    const serverRange = Number.isInteger(minutes) && minutes > 0 ? { value: minutes, unit: "분" } : null;
    const nextRange = restored ? serverRange : selectedRange ?? serverRange;
    if (restored) setCommuteSelection({ city, mode: nextMode, range: nextRange });
    if ((!nextMode || !nextRange) && savedAnswers.length > step.lease) return;
    const prefix = commuteAnswers(city, nextRange, nextMode);
    const next = nextMode && nextRange ? [...prefix, ...savedAnswers.slice(step.lease)] : prefix;
    if (JSON.stringify(next) === JSON.stringify(savedAnswers) && reviewIndex === null) return;
    onFlowChange({ savedAnswers: next, reviewIndex: null, selected: null, focus: false });
  }, [centumOnly, city, coordinator.conditions, coordinator.status, coordinator.reply, selectedMode, selectedRange,
    savedAnswers, reviewIndex, onFlowChange]);
  const showGreeting = started && centumOnly && savedAnswers.length === 0 && reviewIndex === null;
  const nickname = getServerSession()?.nickname?.trim();
  const greetingName = nickname && (nickname.endsWith("님") ? nickname : nickname + "님");
  const showServerCommute = centumOnly && !done;
  const stepAnswer = index => index === monthlyCostStep
    ? (reviewIndex !== monthlyCostStep ? monthlyCostLimitWon : null)
    : answers[index];
  let questionIndex = centumOnly
    ? done ? undefined : questionOrder.find(index => stepAnswer(index) == null && !isSkipped(index, answers)
      && (index !== monthlyCostStep || !monthlyCostSkipped || reviewIndex === monthlyCostStep))
    : answers.length;
  if (centumOnly && !done && !coordinatorContinued && ["needs_input", "waiting"].includes(coordinator.status)) {
    if (coordinator.reply?.missing_fields?.includes("transport_mode")) questionIndex = step.mode;
    else if (coordinator.reply?.missing_fields?.includes("max_commute_minutes")) questionIndex = step.range;
  }
  const questionAnswers = centumOnly && questionIndex === step.building && answers.length > step.building
    ? answers.slice(0, step.building) : answers;
  const isCommuteQuestion = centumOnly && (questionIndex === step.mode || questionIndex === step.range);
  const primaryGate = centumOnly && Boolean(city) && !done && !coordinatorContinued
    && (answersComplete || questionIndex >= step.lease);
  const coordinatorBusy = isCommuteQuestion && ["loading", "needs_confirmation"].includes(coordinator.status);
  const combineCommute = isCommuteQuestion && reviewIndex === null && !mode && !range;
  const isPreferenceQuestion = centumOnly && questionIndex === step.environment;
  const nightWalkChecks = centumOnly && city && range && mode ? nightWalkReferenceChecks : emptyAnswers;
  const showNightWalkGuide = centumOnly && city && range && mode && reviewIndex === null && questionIndex === step.lease;
  // 생활안전지도는 위치를 지정해 여는 공식 링크가 없다(area 파라미터는 지도 초기화 전에 실행돼 지도가 뜨지 않음).
  // 기본 주소로 열고, 사이트 상단의 지역 선택(광역시·도 → 시·군·구 → 읍·면·동)으로 동네를 찾게 안내한다.
  const safemapUrl = "https://www.safemap.go.kr/main/smap_renewal.do";
  const followupCard = isPreferenceQuestion && environmentFollowup
    ? environmentFollowup.order[environmentFollowup.replies.length] : null;
  const supportsBusanRoutes = !city?.searchAreaCode || city.searchAreaCode.startsWith("26");
  const followupQuestion = followupCard
    ? preferenceFollowupQuestion(followupCard, environmentFollowup.pendingContext, supportsBusanRoutes,
      !environmentFollowup.editingId) : null;
  const showPreferencePicker = isPreferenceQuestion && !followupCard;
  const editingSinglePreference = Boolean(environmentFollowup?.editingId);
  const choosingGroups = preferencePhase === "groups";
  const rankingPreferences = preferencePhase === "rank";
  const selectedPreferenceGroups = preferenceGroups.filter(group => selectedGroupIds.includes(group.id));
  const activePreferenceGroup = selectedPreferenceGroups[preferenceGroupIndex];
  const lastPreferenceGroup = preferenceGroupIndex === selectedPreferenceGroups.length - 1;
  const fadingPreferences = preferencePhase === "fading";
  const preferenceCards = [
    ...Object.entries(preferencesByKey).map(([id, [label]]) => ({
      id, label, selected: selectedPreferences.includes(id), custom: false, detail: preferenceNotes[id],
    })),
    ...customPreferenceCards.map(card => ({ ...card, id: "custom:" + card.label, custom: true })),
  ];
  const selectedCards = preferenceCards.filter(card => card.selected);
  const groupLimitReached = selectedGroupIds.length >= maxPreferenceGroups;
  const itemLimitReached = selectedCards.length >= maxPreferenceItems;
  const itemsOverLimit = selectedCards.length > maxPreferenceItems;
  const choosingDetails = preferencePhase === "details";
  const visiblePreferenceCards = rankingPreferences ? selectedCards : preferenceCards.filter(card =>
    card.custom ? (choosingGroups ? !card.groupId : card.groupId === activePreferenceGroup?.id)
      : !choosingGroups && activePreferenceGroup?.keys.includes(card.id));
  const noteTargets = choosingDetails ? visiblePreferenceCards.filter(card => card.selected && !card.custom) : emptyAnswers;
  const noteTarget = noteTargets.some(card => card.id === preferenceNoteTarget) ? preferenceNoteTarget : "";
  const customDraft = (choosingGroups || choosingDetails) && !noteTarget ? preferenceMessage : "";
  const customDraftExceedsLimit = Boolean(customDraft && itemLimitReached
    && !customPreferenceCards.some(card => card.selected && card.label === customDraft));
  const [chosenSavedRoom, setChosenSavedRoom] = useState(null);
  // "새 조건으로 입력하기"를 누르면 저장된 조건 카드를 접고 계약 유형부터 차례로 묻는다.
  const [skipSavedHousing, setSkipSavedHousing] = useState(false);
  const savedHousing = savedHousingReview(agentRequest ? {
    roomTypes: [], depositBudget: null, rentBudget: null, ...savedConditions,
    ...(agentRequest.rent_manwon != null && { dealType: "월세", rentBudget: agentRequest.rent_manwon }),
    ...(agentRequest.deposit_manwon != null && { depositBudget: agentRequest.deposit_manwon }),
  } : savedConditions, chosenSavedRoom);
  const housingReview = centumOnly && questionIndex === step.lease && reviewIndex === null && !skipSavedHousing
    ? savedHousing : null;
  const reusableSavedHousing = Boolean(housingReview && !housingReview.issue);
  const showLiveReply = Boolean((isCommuteQuestion || followupCard || housingReview?.confirmed) && commuteReply);
  const activeTopic = done ? null : chatTopic(questionIndex);
  const progressTopic = done ? "result" : primaryGate ? "commute" : activeTopic;
  const topicIndex = chatTopics.findIndex(([key]) => key === progressTopic);
  const applicableQuestions = questionOrder.filter(index => !isSkipped(index, answers));
  const completedQuestions = applicableQuestions.filter(index => stepAnswer(index) != null
    || (index === monthlyCostStep && monthlyCostSkipped && reviewIndex !== monthlyCostStep));
  const progressPercent = done ? 100 : Math.round(100 * completedQuestions.length / applicableQuestions.length);
  const editableTopics = centumOnly && !followupCard ? chatTopics.slice(0, topicIndex) : [];
  const answeredSteps = questionOrder.filter(index => stepAnswer(index) != null);
  const visibleSteps = answeredSteps;
  const visibleFollowups = activeTopic === "environment" ? environmentFollowup?.replies ?? emptyAnswers : emptyAnswers;
  const savedTargetRegions = agentRequest?.region || savedConditions?.targetRegions?.map(formatRegionShort).filter(Boolean).join(" · ");
  const savedConditionRows = [
    savedTargetRegions && ["희망 지역", savedTargetRegions],
    savedWorkRegion && savedWorkplace && ["근무지", savedWorkplace],
    ...(savedHousing?.items ?? []),
  ].filter(Boolean);
  let question = getQuestion(questionAnswers);
  if (centumOnly && questionIndex === step.city) {
    question = {
      title: workplaceSearchRegion ? "어느 건물로 출근하세요?" : "새 직장은 어디에 있어요?",
      description: workplaceSearchRegion
        ? "아래 대화창에 건물명이나 도로명과 건물번호를 적어주세요. 저장한 근무 지역에서 찾을게요."
        : "아래 대화창에 시·군·구와 함께 건물명이나 도로명 주소를 적어주세요.",
      placeholder: workplaceSearchRegion ? "예: 센텀시티역, 센텀남대로 76" : "예: 나주 한국전력공사 본사",
      choices: [],
    };
  } else if (combineCommute) {
    question = {
      title: "어떻게, 몇 분까지 출근할 수 있어요?",
      description: "교통수단과 편도 통근 상한을 모두 고르면 다음으로 넘어가요. 한 문장으로 알려줘도 돼요.",
      placeholder: "예: 버스로 편도 30분까지",
      choices: [],
    };
  } else if (centumOnly && questionIndex === step.mode) {
    question = {
      title: "무엇을 타고 출근할 예정이에요?",
      description: "주로 이용할 교통수단을 골라주세요.",
      placeholder: "예: 버스와 지하철을 같이 타요",
      choices: ["자차", "버스", "지하철", "버스+지하철"],
    };
  } else if (centumOnly && questionIndex === step.range) {
    question = {
      title: "편도 출퇴근 시간은 어느 정도까지 괜찮아요?",
      description: "30분이나 1시간처럼 편도에 쓸 수 있는 최대 시간을 알려주세요.",
      placeholder: "예: 편도 30분",
      choices: ["20분", "30분", "45분", "1시간"],
    };
  } else if (questionIndex === monthlyCostStep) {
    question = type === "월세" ? {
      title: "월세와 관리비를 합쳐 한 달에 얼마까지 괜찮아요?",
      description: "예를 들어 월세 50만 원에 관리비 10만 원이면 60만 원이에요.",
      placeholder: "예: 월 60만 원까지",
      choices: ["50만 원", "60만 원", "80만 원"],
    } : {
      title: "관리비로 한 달에 얼마까지 괜찮아요?",
      description: "전세 보증금과 별도로 매달 낼 관리비 한도를 알려주세요.",
      placeholder: "예: 월 15만 원까지",
      choices: ["10만 원", "15만 원", "20만 원"],
    };
  }
  const requestedFinal = useMemo(
    () => centumOnly && done
      ? finalConditions(answers, environmentPreferenceOrder, environmentPreferenceDetails, monthlyCostLimitWon)
      : undefined,
    [centumOnly, done, answers, environmentPreferenceOrder, environmentPreferenceDetails, monthlyCostLimitWon],
  );
  useEffect(() => {
    if (started && centumOnly && isPreferenceQuestion && !done) {
      loadKakaoMaps().catch(() => {});
    }
  }, [started, centumOnly, isPreferenceQuestion, done]);
  const finalResult = useNeighborhoodCandidates(started && centumOnly && done, city, range, mode, requestedFinal, agentRequest?.workflowId);
  const final = finalResult.walkLimits && requestedFinal
    ? { ...requestedFinal, maxWalkMinutes: finalResult.walkLimits } : requestedFinal;
  const showQuietReference = final?.preferences.includes("AWAY_FROM_MAJOR_ROADS") ?? false;
  const unscoredEnvironmentCards = environmentPreferenceOrder.filter(card =>
    !cityReferencePreferences.has(card.id) && !rankingPreference(card));
  const result = done ? finalResult : {
    ...coordinator, status: coordinator.status === "ready" ? "ready"
      : coordinator.status === "loading" ? "loading" : ["error", "stale"].includes(coordinator.status) ? "error" : "idle",
  };
  const rows = useMemo(() => centumOnly ? result.rows : getRecommendations(answers),
    [answers, centumOnly, result.rows]);
  const mapAnswers = useMemo(() => {
    const visibleAnswers = showServerCommute ? answers.slice(0, step.mode + 1) : answers;
    return centumOnly && !city?.searchAreaCode && city?.name === centumCity.name
      ? [centumCity, ...visibleAnswers.slice(1)] : visibleAnswers;
  }, [answers, centumOnly, city, showServerCommute]);
  const guidedChoice = demoScenario?.answers[answers.length];
  const winner = rows.find(row => row.rank === 1);
  const selectedRow = rows.find(row => row.name === selected)
    ?? (centumOnly && done ? winner ?? rows.find(row => row.status !== "NOT_MATCHED") : null);
  const showNightWalkPanel = centumOnly && done && Boolean(selectedRow);
  const mapLeader = centumOnly && done ? winner ?? rows.find(row => row.referenceRank === 1) : null;
  const showMap = !centumOnly || Boolean(city);
  const previewMap = centumOnly && Boolean(city) && !done && result.status !== "ready";
  const previewLocations = useCandidateLocations(started && centumOnly && !city?.searchAreaCode);
  const mapRows = previewMap && !city?.searchAreaCode ? previewLocations : rows;
  const matchedCommuteNames = showNightWalkGuide && result.status === "ready"
    ? rows.filter(row => row.status === "MATCHED").map(row => row.name) : emptyAnswers;
  const unverifiedCommuteNames = showNightWalkGuide && result.status === "ready"
    ? rows.filter(row => row.status === "NEEDS_REVIEW").map(row => row.name) : emptyAnswers;
  const commuteNotice = commuteStageNotice(centumOnly && !done && Boolean(mode && range), result, range,
    () => edit(step.range), result.retry);
  // 집 비교하기에서 매물별로 비교할 생활선호(점수에 쓰는 항목만, 고른 순위 순서)
  const lifestylePreferences = centumOnly ? [...new Set(environmentPreferenceOrder.map(measuredPreference).filter(Boolean))]
    .map(key => ({ key, label: criterionLabel(key) })) : [];
  const listingSearchFor = (row, housingOnly = false) => ({
    city: city.searchAreaCode && row.name.includes(" ") ? row.name.split(" ")[0] : city.name,
    neighborhood: city.searchAreaCode && row.name.includes(" ") ? row.name.split(" ").slice(1).join(" ") : row.name,
    regionCode: row.regionCode,
    latitude: row.at?.[0], longitude: row.at?.[1], lease: type,
    building: answers[step.building], room: answers[step.room],
    budgetManwon: answers[step.budget], depositManwon: answers[step.deposit], monthlyCostLimitWon,
    // 매물을 집 비교에 담을 때 이사계획 동네 카드에 그대로 보여줄 요약입니다.
    summary: [answerLabel(step.range, answers[step.range]), mode, type].filter(Boolean).join(" · "),
    preferences: housingOnly ? [] : lifestylePreferences,
    comparisonPreferenceLabels: housingOnly ? {} : Object.fromEntries(
      (final?.preferences ?? lifestylePreferences.map(item => item.key)).map(key => [key, criterionLabel(key)])),
    reviewPreferences: housingOnly ? [] : environmentPreferenceOrder.filter(card => !card.custom).map(card => {
      const limit = final?.maxWalkMinutes?.[measuredPreference(card)];
      return limit == null ? card.label : card.label + " · 최대 도보 " + limit + "분";
    }),
    rentalExampleConditions: {
      housing: final?.housing,
      preferences: housingOnly ? [] : final?.preferences ?? lifestylePreferences.map(item => item.key),
      preferenceOrder: housingOnly ? [] : final?.preferenceOrder ?? lifestylePreferences.map(item => item.key),
      maxWalkMinutes: housingOnly ? {} : final?.maxWalkMinutes ?? {},
      preferenceContexts: housingOnly ? {} : final?.preferenceContexts ?? {},
      busRouteNumber: housingOnly ? null : final?.busRouteNumber ?? null,
    },
    // 예시 매물로 대체할 때는 기존 시설 핀을 활용합니다.
    facilities: (housingOnly ? [] : row.facilities ?? [])
      .filter(facility => Number.isFinite(facility.latitude) && Number.isFinite(facility.longitude))
      .map(({ preference, name, latitude, longitude }) => ({ preference, name, latitude, longitude })),
    walkTargets: Object.fromEntries((housingOnly ? [] : lifestylePreferences).map(({ key }) =>
      [key, final?.maxWalkMinutes?.[key] ?? defaultWalkTarget(key)])),
  });
  const findListings = onFindListings && (row => onFindListings(listingSearchFor(row)));
  const housingListingRows = showHousingListingChoices
    ? rows.filter(row => row.status === "MATCHED" || row.status === "NEEDS_REVIEW")
    : emptyAnswers;
  const canSave = selectedRow && selectedRow.status !== "NOT_MATCHED"
    && (!demoScenario || selectedRow.name === demoScenario.neighborhood);
  function saveNeighborhood(row, housingOnly = false) {
    const search = listingSearchFor(row, housingOnly);
    onSaveNeighborhood({
      city: search.city,
      name: search.neighborhood,
      ...(row.at && { at: row.at }),
      conditions: search.summary,
      ...(search.preferences.length && { preferences: search.preferences }),
      ...(!demoScenario && { maruSearch: search }),
    });
  }
  const saveSelected = onSaveNeighborhood && canSave ? () => saveNeighborhood(selectedRow) : null;
  const previousIndex = questionOrder.findLast(index => stepAnswer(index) != null) ?? -1;
  useEffect(() => {
    setInput("");
    setError("");
    setShowHousingListingChoices(false);
    const editingPreferences = centumOnly && reviewIndex === step.environment;
    const previousKeys = editingPreferences && environmentPreferenceOrder.length
      ? environmentPreferenceOrder.filter(card => !card.custom && card.id !== "AIR_QUALITY" && card.id !== "NIGHT_WALK").map(card => card.id)
      : editingPreferences ? savedAnswers[step.environment] ?? emptyAnswers : [];
    setSelectedPreferences(previousKeys);
    const storedCards = editingPreferences ? environmentPreferenceOrder : emptyAnswers;
    setSelectedGroupIds([...new Set([...groupsForPreferences(previousKeys), ...storedCards.map(card => card.groupId).filter(Boolean)])]);
    setPreferenceGroupIndex(0);
    setPreferenceNoteTarget("");
    setPreferenceSuggestion(null);
    setPreferenceSuggestionError("");
    setPreferenceNotes(Object.fromEntries(storedCards.filter(card => card.detail).map(card => [card.id, card.detail])));
    setCustomPreferenceCards(editingPreferences ? customEnvironmentPreferences.map(label => ({
      label, selected: true, groupId: storedCards.find(card => card.custom && card.label === label)?.groupId,
    })) : []);
    setPreferencePhase("groups");
    setPreferenceOrder(editingPreferences ? environmentPreferenceOrder.filter(card => card.ranked !== false && rankingPreference(card)).slice(0, maxPriorityItems).map(card => card.id) : []);
    setCommuteReply(null);
    return () => {
      commuteRequest.current?.abort();
      commuteRequest.current = null;
      preferenceRequest.current?.abort();
      preferenceRequest.current = null;
    };
  }, [centumOnly, customEnvironmentPreferences, environmentPreferenceOrder, savedAnswers, reviewIndex, started, monthlyCostLimitWon]);

  useEffect(() => {
    if (!started || !showPreferencePicker) setPreferencePicking(false);
    else if (reviewIndex === step.environment) setPreferencePicking(true);
    setPreferenceMessage("");
    setMinutesTarget(null);
  }, [started, showPreferencePicker, reviewIndex]);

  const followupCardId = followupCard?.id;
  const followupQuestionKind = followupQuestion?.kind;
  const workplaceTurnId = questionIndex === step.city ? workplaceTurn?.id : undefined;
  const workplaceReply = workplaceTurnId ? workplaceTurn.reply : undefined;
  useLayoutEffect(() => {
    const thread = conversationRef.current;
    const turn = currentTurnRef.current;
    if (!thread || !turn) return;
    if ((showGreeting && !workplaceTurnId) || done) {
      thread.scrollTop = 0;
      return;
    }
    const latestPreference = preferenceMessages.at(-1);
    const newExchange = latestPreference !== lastScrolledPreference.current && preferencePanelRef.current
      ? preferenceExchangeRef.current : null;
    lastScrolledPreference.current = latestPreference;
    const activeBubble = workplaceTurnRef.current ?? liveReplyRef.current ?? newExchange ?? preferencePanelRef.current ?? turn;
    const bounds = activeBubble.getBoundingClientRect();
    const offset = bounds.top - thread.getBoundingClientRect().top;
    if (workplaceReply && offset >= thread.clientHeight) return;
    const contextSpace = activeBubble === turn ? Math.min(110, Math.max(0, thread.clientHeight - bounds.height - 36)) : 0;
    thread.scrollTop += offset - 14 - contextSpace;
  }, [started, questionIndex, followupCardId, followupQuestionKind, done, reviewIndex, showConditions, showGreeting,
    showLiveReply, workplaceTurnId, workplaceReply, preferencePicking, preferencePhase, preferenceGroupIndex, preferenceMessages]);

  useEffect(() => {
    setInput("");
    setError("");
    setFollowupPrompt("");
  }, [followupCardId, followupQuestionKind]);

  useEffect(() => {
    if (!fadingPreferences) return;
    const delay = window.setTimeout(() => setPreferencePhase("rank"), 200);
    return () => window.clearTimeout(delay);
  }, [fadingPreferences]);

  function clearWorkplaceSearch() {
    workplaceSearch.current += 1;
    setWorkplaceTurns([]);
  }

  function confirmWorkplace(workplace) {
    setCommuteSelection(null);
    setSentAnswers({});
    setPreferenceMessages([]);
    setInput("");
    setError("");
    setCoordinatorContinued(false);
    onFlowChange({ savedAnswers: [{ ...workplace, searchAreaCode }], aiCommuteInputs: {}, reviewIndex: null, selected: null,
      focus: false, environmentFollowup: null });
  }

  async function findWorkplace(text) {
    const request = ++workplaceSearch.current;
    const normalized = text.trim().replace(/\s+/g, " ");
    setWorkplaceTurns(previous => [...previous, { id: request, text }]);
    setInput("");
    setError("");
    function reply(message, options = []) {
      if (workplaceSearch.current !== request) return;
      setWorkplaceTurns(previous => previous.map(turn => turn.id === request
        ? { ...turn, reply: message, options } : turn));
    }
    if (workplaceSearchRegion && normalized === workplaceSearchRegion) {
      reply("건물명이나 도로명과 건물번호를 조금 더 알려주세요.");
      return;
    }
    const query = workplaceSearchRegion && !normalized.startsWith(workplaceSearchRegion + " ")
      ? workplaceSearchRegion + " " + normalized : normalized;
    try {
      const options = await searchWorkplaces(query);
      reply(options.length ? `근무지 후보 ${options.length}곳을 찾았어요.`
        : "검색 결과가 없어요. 시·군·구를 포함한 주소나 다른 건물명으로 다시 알려주세요.", options);
    } catch {
      reply("근무지 검색에 연결하지 못했어요. 잠시 후 다시 보내주세요.");
    }
  }

  function submit(value, fromComposer = false) {
    if (!fromComposer && sentAnswers[questionIndex]) {
      setSentAnswers(previous => ({ ...previous, [questionIndex]: undefined }));
    }
    if (centumOnly && questionIndex === step.city) {
      void findWorkplace(value);
      return;
    }
    if (centumOnly && questionIndex === step.mode) {
      const selectedMode = Object.hasOwn(transportModes, value) ? value : null;
      if (!selectedMode) {
        setError("자차, 버스, 지하철, 버스+지하철 중 하나를 골라주세요.");
        return;
      }
      saveCommute({ mode: selectedMode });
      return;
    }
    if (centumOnly && questionIndex === step.range) {
      const next = plainCommuteDuration.test(value.trim()) ? addAnswer([city], value) : null;
      if (!next) {
        setError("30분이나 1시간 30분처럼 편도 시간을 입력해 주세요.");
        return;
      }
      saveCommute({ range: next[step.range] });
      return;
    }
    if (questionIndex === monthlyCostStep) {
      const limit = parseMonthlyCostLimit(value);
      if (limit === null) {
        setError("60만 원이나 600,000원처럼 한 달 지출 상한을 입력해 주세요.");
        return;
      }
      onFlowChange({ monthlyCostLimitWon: limit, monthlyCostSkipped: false, reviewIndex: reviewIndex === step.environment ? reviewIndex : null,
        selected: null, showConditions: false, focus: false });
      return;
    }
    const next = addAnswer(questionAnswers, value);
    if (!next) {
      setError("지금 질문에 맞게 예시처럼 한 번 더 알려주세요.");
      return;
    }
    if (centumOnly && answers.length === step.room && !supportedRoom(next[step.room])) {
      setError("비교할 방 구조를 하나 골라주세요.");
      return;
    }
    if (centumOnly && [step.budget, step.deposit].includes(answers.length)
      && !Number.isSafeInteger(toWon(next[answers.length]))) {
      setError("예산 범위를 다시 확인해 주세요.");
      return;
    }
    // 발표 예시의 질문 순서와 안내 답변을 유지합니다.
    if (guidedChoice) {
      const index = answers.length;
      const expected = addAnswer(answers, guidedChoice);
      if (!expected || answerLabel(index, next[index]) !== answerLabel(index, expected[index])) {
        setError(`이 발표 예시는 ‘${guidedChoice}’로 이어져요. 해당 답을 선택하거나 입력해 주세요.`);
        return;
      }
    }
    if (next.length === step.arrival) next.push(null);
    if (questionAnswers !== answers) next.push(...answers.slice(next.length));
    const leaseChanged = centumOnly && questionIndex === step.lease && next[step.lease] !== savedAnswers[step.lease];
    onFlowChange({ savedAnswers: next, reviewIndex: null, selected: null, focus: false,
      ...(leaseChanged ? { monthlyCostLimitWon: null, monthlyCostSkipped: false } : {}),
      ...(questionIndex === step.lease ? { housingAiReply: null } : {}) });
  }

  function dismissCommuteReply() {
    commuteRequest.current?.abort();
    commuteRequest.current = null;
    setCommuteReply(null);
  }

  function chooseCommuteOption(option) {
    dismissCommuteReply();
    const next = { ...commuteDraft, ...option };
    if (next.mode && next.range) {
      saveCommute(next);
    } else {
      setCommuteDraft(next);
      setError("");
    }
  }

  function saveCommute(suggestion, aiInput = null) {
    if (combineCommute) suggestion = { ...commuteDraft, ...Object.fromEntries(
      Object.entries(suggestion).filter(([, value]) => value != null),
    ) };
    if (centumOnly && coordinatorBusy) return;
    setCommuteDraft({});
    if (centumOnly) {
      flushSync(() => setCommuteSelection({
        city, mode: suggestion.mode ?? selectedMode ?? savedAnswers[step.mode],
        range: suggestion.range ?? selectedRange ?? savedAnswers[step.range],
      }));
      void coordinator.send("동네 추천").then(result => { if (result) setInput(""); });
      return;
    }
    const inputs = { ...aiCommuteInputs };
    if (suggestion.mode) inputs[step.mode] = aiInput ? { message: aiInput } : null;
    if (suggestion.range) inputs[step.range] = aiInput ? { message: suggestion.mode ? null : aiInput } : null;
    const nextRange = suggestion.range ?? range ?? (reviewIndex !== null ? savedAnswers[step.range] : null);
    const nextMode = suggestion.mode ?? mode ?? (reviewIndex !== null ? savedAnswers[step.mode] : null);
    const commute = commuteAnswers(city, nextRange, nextMode);
    setInput("");
    setError("");
    setCommuteReply(null);
    onFlowChange({
      savedAnswers: reviewIndex !== null && nextRange && nextMode ? [...commute, ...savedAnswers.slice(step.lease)] : commute,
      aiCommuteInputs: inputs, reviewIndex: null, selected: null, focus: false,
    });
  }

  async function interpretReply(message, purpose = "commute", context) {
    if (commuteRequest.current) return;
    const controller = new AbortController();
    commuteRequest.current = controller;
    setError("");
    setCommuteReply({ prompt: message, text: "", status: "loading", suggestion: null });
    let suggestion = null;

    try {
      let text = "";
      const status = await readMaruReply(message, controller.signal, fragment => {
        text += fragment;
        if (!controller.signal.aborted) {
          setCommuteReply(current => current && { ...current, text });
        }
      }, parsed => { suggestion = parsed; }, purpose, context);
      if (!controller.signal.aborted) {
        if (status === "done" && suggestion && purpose === "commute") {
          saveCommute(suggestion, message);
        } else if (status === "done" && suggestion && purpose === "housing") {
          acceptSavedHousingConditions(suggestion, message);
        } else {
          setCommuteReply(current => current && { ...current, text, status, suggestion });
        }
      }
    } catch {
      if (!controller.signal.aborted) setCommuteReply({ prompt: message, text: "", status: "error", suggestion: null });
    } finally {
      if (commuteRequest.current === controller) commuteRequest.current = null;
    }
  }

  function acceptSavedHousingConditions(changes = {}, aiInput = null, interpretedWithAi = true, addDetails = false) {
    if (!housingReview?.confirmed) return;
    const [lease, room, budget, deposit] = housingReview.confirmed;
    const sameLease = lease === savedAnswers[step.lease];
    const building = addDetails ? null : (sameLease ? savedAnswers[step.building] : null) ?? noPreference;
    const costLimit = !addDetails && sameLease ? monthlyCostLimitWon : null;
    const monthly = lease === "월세";
    const { depositWon, monthlyRentWon } = changes;
    const nextDeposit = depositWon == null ? null : depositWon / 10000;
    const nextRent = monthlyRentWon == null ? null : monthlyRentWon / 10000;
    const updated = [
      nextDeposit == null ? null : "보증금 한도 " + money(nextDeposit),
      nextRent == null ? null : "월세 한도 " + money(nextRent),
    ].filter(Boolean);
    const acknowledgement = updated.length
      ? updated.join(" · ") + "으로 바꾸고 나머지 조건은 그대로 둘게요."
      : "저장된 주택 조건으로 이어갈게요.";
    setInput("");
    setError("");
    setCommuteReply(null);
    onFlowChange({
      savedAnswers: [...answers, lease, building, room, monthly ? nextRent ?? budget : nextDeposit ?? budget,
        monthly ? nextDeposit ?? deposit : null, ...(sameLease ? savedAnswers.slice(step.environment) : [])],
      housingAiReply: aiInput ? { prompt: aiInput, text: acknowledgement, interpretedWithAi } : null,
      reviewIndex: null, selected: null, focus: false,
      monthlyCostLimitWon: costLimit,
      monthlyCostSkipped: !addDetails && costLimit == null,
    });
  }

  function submitInput(event) {
    event.preventDefault();
    const typed = input.trim();
    if (!typed || composerDisabled) return;
    if (centumOnly && questionIndex === step.city) {
      submit(typed, true);
      return;
    }
    setInput("");
    setError("");
    if (done && result.status === "question") {
      const minutes = typed.match(/^(?:도보\s*)?(\d+)\s*(?:분(?:\s*이내)?)?$/)?.[1];
      const answer = typed === "건너뛰기" ? "skip" : result.pending.question.choices.find(choice => String(choice) === minutes);
      const reply = answer == null ? "제시된 도보시간을 입력하거나 ‘건너뛰기’라고 보내주세요." : "입력한 답으로 동네를 다시 비교할게요.";
      setPreferenceMessages(previous => [...previous, { text: typed, reply }]);
      if (answer != null) void result.answer(answer);
      return;
    }
    if (showPreferencePicker) {
      sendPreferenceMessage(typed);
      return;
    }
    if (followupCard) {
      setFollowupPrompt(typed);
      savePreferenceFollowup(typed);
      return;
    }
    setSentAnswers(previous => ({ ...previous, [questionIndex]: typed }));
    if (housingReview?.confirmed && !["월세", "전세"].includes(typed)) {
      const [lease, room, budget, deposit] = housingReview.confirmed;
      const monthly = lease === "월세";
      const housing = {
        leaseType: monthly ? "MONTHLY" : "JEONSE",
        roomType: roomTypes[room] ?? null,
        depositWon: toWon(monthly ? deposit : budget),
        monthlyRentWon: monthly ? toWon(budget) : null,
      };
      const localDecision = parseHousingConfirmation(typed, housing);
      if (localDecision) acceptSavedHousingConditions(localDecision, typed, false);
      else interpretReply(typed, "housing", housing);
      return;
    }
    const combined = isCommuteQuestion ? parseCombinedCommute(typed, city) : null;
    if (combined) {
      saveCommute(combined);
      return;
    }
    const value = isCommuteQuestion && combinedTransitInput.test(typed)
      ? "버스+지하철" : typed;
    if (isCommuteQuestion && questionIndex === step.mode && plainCommuteDuration.test(value)) {
      const next = addAnswer([city], value);
      if (!next) {
        setError("30분이나 1시간 30분처럼 유효한 편도 시간을 입력해 주세요.");
        return;
      }
      setSentAnswers(previous => ({ ...previous, [step.mode]: undefined, [step.range]: typed }));
      saveCommute({ range: next[step.range] });
      return;
    }
    const isShortcut = questionIndex === step.mode
      ? Object.hasOwn(transportModes, value) : plainCommuteDuration.test(value);
    if (isCommuteQuestion && Object.hasOwn(transportModes, value)) {
      saveCommute({ mode: value });
      return;
    }
    if (isCommuteQuestion && !isShortcut) {
      void coordinator.send(value).then(result => { if (result) setInput(""); });
      return;
    }
    dismissCommuteReply();
    submit(value, true);
  }

  function sendPreferenceMessage(text) {
    setPreferencePicking(true);
    setShowHousingListingChoices(false);
    let reply;
    if (minutesTarget) {
      const value = text.match(/^(?:도보\s*)?(\d{1,3})\s*(?:분(?:\s*이내)?)?$/)?.[1];
      if (text !== "기본" && !(Number(value) > 0)) {
        reply = "도보시간을 1~999분으로 적어주세요. 기본값을 쓰려면 ‘기본’이라고 보내주세요.";
      } else {
        setPreferenceSuggestion(previous => ({ ...previous, cards: previous.cards.map(card => card.id === minutesTarget
          ? { ...card, minutes: value ? String(Number(value)) : "" } : card) }));
        reply = criterionLabel(minutesTarget) + " 도보시간을 " + (value ? Number(value) + "분으로" : "기본값으로") + " 바꿨어요.";
        setMinutesTarget(null);
      }
    } else if (noteTarget) {
      setPreferenceNotes(previous => ({ ...previous, [noteTarget]: text }));
      reply = criterionLabel(noteTarget) + "의 세부 조건에 반영했어요.";
      setPreferenceNoteTarget("");
    } else {
      clearPreferenceSuggestion();
      setPreferenceMessage(text);
      reply = "이 내용을 카드로 추가하거나, 문장에서 생활환경 조건을 찾을 수 있어요.";
    }
    setPreferenceMessages(previous => [...previous, { text, reply }]);
  }

  function clearPreferenceSuggestion() {
    setMinutesTarget(null);
    preferenceRequest.current?.abort();
    preferenceRequest.current = null;
    setPreferenceSuggestion(null);
    setPreferenceSuggestionError("");
  }

  async function suggestPreferences() {
    if (!customDraft || preferenceRequest.current) return;
    const controller = new AbortController();
    preferenceRequest.current = controller;
    setPreferenceSuggestion({ loading: true });
    setPreferenceSuggestionError("");
    try {
      let result;
      const status = await readMaruReply(customDraft, controller.signal, () => {}, value => {
        result = value;
      }, "preferences");
      if (controller.signal.aborted) return;
      const cards = result?.cards;
      if (status !== "done" || !Array.isArray(cards) || (!cards.length && !result.memo)) {
        setPreferenceSuggestion(null);
        setPreferenceSuggestionError(status === "login-required" ? "로그인하면 문장을 카드로 연결할 수 있어요."
          : status === "rate-limited" ? "요청이 많아요. 잠시 후 다시 시도해 주세요."
          : "카드를 제안하지 못했어요. 다시 시도하거나 직접 골라주세요.");
        return;
      }
      const allowed = ["PARK", "CONVENIENCE_STORE", "GYM", "PC_BANG"];
      if (cards.some(card => !allowed.includes(card.id) || !["SELECT", "REMOVE"].includes(card.action))
          || new Set(cards.map(card => card.id)).size !== cards.length) throw new Error("Invalid preference suggestion");
      setPreferenceSuggestion({ cards: cards.map(card => ({
        ...card, include: true, minutes: card.minutes == null ? "" : String(card.minutes),
      })), memo: typeof result.memo === "string" ? result.memo : "" });
    } catch {
      if (!controller.signal.aborted) {
        setPreferenceSuggestion(null);
        setPreferenceSuggestionError("문장을 해석하지 못했어요. 다시 시도하거나 직접 골라주세요.");
      }
    } finally {
      if (preferenceRequest.current === controller) preferenceRequest.current = null;
    }
  }

  function applySuggestedPreferences() {
    const cards = preferenceSuggestion.cards.filter(card => card.include);
    const keys = new Set(selectedPreferences);
    const notes = { ...preferenceNotes };
    for (const card of cards) {
      if (card.action === "REMOVE") {
        keys.delete(card.id);
        delete notes[card.id];
        continue;
      }
      const minutes = Number(card.minutes);
      if (card.minutes && (!Number.isInteger(minutes) || minutes < 1 || minutes > 999)) {
        setPreferenceSuggestionError("도보시간을 1~999분 사이의 정수로 입력해 주세요.");
        return;
      }
      keys.add(card.id);
      if (card.minutes || card.running) {
        const existing = knownPreferenceDetails({ id: card.id }, notes[card.id]);
        const context = card.running ? "러닝" : card.id === "PARK" ? existing.contextAnswer : null;
        const limit = card.minutes ? minutes : existing.maxWalkMinutes;
        notes[card.id] = [context, limit == null ? null : "도보 " + limit + "분 이내"].filter(Boolean).join(", ");
      }
    }
    const groups = [...new Set([...selectedGroupIds, ...groupsForPreferences([...keys])])];
    const memo = preferenceSuggestion.memo.trim();
    const memoLabel = memo ? "참고 메모 · " + memo : "";
    const custom = customPreferenceCards.filter(card => card.selected);
    const order = preferenceOrder.filter(id => keys.has(id) || custom.some(card => id === "custom:" + card.label));
    const first = cards.filter(card => card.action === "SELECT" && card.firstPriority);
    const nextOrder = first.length === 1 ? [first[0].id, ...order.filter(id => id !== first[0].id)] : order;
    if (groups.length > maxPreferenceGroups || keys.size + custom.filter(card => card.label !== memoLabel).length
        + Number(Boolean(memo)) > maxPreferenceItems || nextOrder.length > maxPriorityItems) {
      setPreferenceSuggestionError("대분류 최대 3개, 세부 항목 최대 10개, 우선순위 최대 3개예요. 항목을 줄여주세요.");
      return;
    }
    setSelectedPreferences([...keys]);
    setSelectedGroupIds(groups);
    setPreferenceNotes(notes);
    setPreferenceOrder(nextOrder);
    if (memoLabel) setCustomPreferenceCards(previous => [...previous.filter(card => card.label !== memoLabel),
      { label: memoLabel, selected: true }]);
    clearPreferenceSuggestion();
    setPreferenceMessage("");
  }

  function savePreferenceInput() {
    if (customDraft && !selectCustomPreference(customDraft)) return false;
    setPreferenceNoteTarget("");
    setPreferenceMessage("");
    return true;
  }

  function selectCustomPreference(label) {
    if (customPreferenceCards.some(card => card.label === label && card.selected)) return true;
    if (itemLimitReached) return false;

    const groupId = choosingDetails ? activePreferenceGroup?.id : undefined;
    setCustomPreferenceCards(previous => [
      ...previous.filter(card => card.label !== label),
      { label, selected: true, groupId },
    ]);
    return true;
  }

  function togglePreferenceGroup(group) {
    const isSelected = selectedGroupIds.includes(group.id);
    if (!isSelected && groupLimitReached) return;
    setSelectedGroupIds(previous => isSelected
      ? previous.filter(id => id !== group.id) : [...previous, group.id]);
    if (isSelected) {
      setSelectedPreferences(previous => previous.filter(key => !group.keys.includes(key)));
      setCustomPreferenceCards(previous => previous.map(card =>
        card.groupId === group.id ? { ...card, selected: false } : card));
    }
  }

  function beginPreferenceDetails() {
    if (!selectedPreferenceGroups.length) {
      beginPreferenceRanking();
      return;
    }

    if (!savePreferenceInput()) return;
    setPreferenceGroupIndex(0);
    setPreferencePhase("details");
  }

  function beginPreferenceRanking() {
    if (itemsOverLimit) return;
    const typed = customDraft;
    if (!selectedCards.length && !typed) {
      savePreferences([]);
      return;
    }

    const selectedIds = new Set(selectedCards.map(card => card.id));
    if (!savePreferenceInput()) return;
    if (typed) selectedIds.add("custom:" + typed);
    setPreferenceOrder(previous => previous.filter(id => selectedIds.has(id)));
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const hasUnselectedVisibleCards = !choosingGroups && visiblePreferenceCards.some(card => !card.selected);
    setPreferencePhase(!reduceMotion && hasUnselectedVisibleCards ? "fading" : "rank");
  }

  function togglePreferenceCard(card) {
    if (!rankingPreferences && !card.selected && itemLimitReached) return;
    if (rankingPreferences) {
      setPreferenceOrder(previous => previous.includes(card.id)
        ? previous.filter(id => id !== card.id)
        : previous.length < maxPriorityItems && rankingPreference(card) ? [...previous, card.id] : previous);
    } else if (card.custom) {
      setCustomPreferenceCards(previous => previous.map(item =>
        item.label === card.label ? { ...item, selected: !item.selected } : item));
    } else {
      if (card.selected && card.id === noteTarget) {
        setPreferenceNoteTarget("");
        setInput("");
      }
      setSelectedPreferences(previous => previous.includes(card.id)
        ? previous.filter(id => id !== card.id)
        : [...previous, card.id]);
    }
  }

  function finishPreferenceRanking() {
    const selectedById = new Map(selectedCards.map(card => [card.id, card]));
    const ranked = preferenceOrder.map(id => selectedById.get(id)).filter(Boolean);
    const rankedIds = new Set(ranked.map(card => card.id));
    const ordered = [...ranked, ...selectedCards.filter(card => !rankedIds.has(card.id))];
    if (itemsOverLimit) return;
    if (!ordered.length) {
      savePreferences([]);
      return;
    }
    setPreferencePicking(false);
    const allOrder = ordered.map(({ id, label, custom, detail, groupId }) => ({ id, label, custom, detail, groupId, ranked: rankedIds.has(id) }));
    const needsClarification = card => {
      const note = card.detail ?? "";
      const key = measuredPreference(card);
      if (!note || !key || prefilledPreference(card)) return false;
      const asksForRoute = supportsBusanRoutes && ((key === "BUS_STOP" && /번|노선/.test(note))
        || (key === "STATION_ACCESS" && /호선|동해선|노선/.test(note)));
      const known = knownPreferenceDetails(card, note);
      return (asksForRoute && !known.contextAnswer) || (/도보|걸어서/.test(note) && known.maxWalkMinutes == null);
    };
    if (centumOnly && getMaruAccessToken()) {
      // The graph probes the ranking before asking about any remaining walking limit.
      advancePreferenceFollowups({ order: [], allOrder, replies: [] });
      return;
    }
    const walkingPriority = allOrder.find(card => card.ranked && measuredPreference(card));
    const followupOrder = allOrder.filter(card => needsClarification(card)
      || (card === walkingPriority && measuredPreference(card) !== "CONVENIENCE_STORE"
        && !knownPreferenceDetails(card, card.detail).maxWalkMinutes));
    advancePreferenceFollowups({ order: followupOrder, allOrder, replies: [] });
  }

  function advancePreferenceFollowups(flow) {
    const { order, allOrder, replies } = flow;
    const next = [...replies];
    while (next.length < order.length) {
      const card = order[next.length];
      const previous = environmentPreferenceOrder.find(item => item.id === card.id);
      const remembered = previous?.detail === card.detail && previous
        ? environmentPreferenceDetails.find(detail => detail.id === card.id) : null;
      const known = remembered ?? prefilledPreference(card);
      if (!known) break;
      next.push(known);
    }
    if (next.length === order.length) {
      const details = flow.editingId
        ? [...environmentPreferenceDetails.filter(detail => detail.id !== flow.editingId), ...next]
        : next;
      savePreferences(allOrder ?? order, details);
    } else {
      onFlowChange({ environmentFollowup: { ...flow, replies: next, pendingContext: undefined } });
    }
  }

  function savePreferenceFollowup(answer, confirmedMinutes = null) {
    if (!followupCard) return;
    const { order, replies, pendingContext } = environmentFollowup;
    const note = answer.trim() || null;
    const supplied = knownPreferenceDetails(followupCard, note);
    const existing = knownPreferenceDetails(followupCard, followupCard.detail);
    let contextAnswer = supplied.contextAnswer ?? pendingContext?.answer ?? existing.contextAnswer;
    let maxWalkMinutes = confirmedMinutes ?? supplied.maxWalkMinutes ?? existing.maxWalkMinutes;
    if (followupQuestion.kind === "context") {
      contextAnswer = supplied.contextAnswer ?? null;
      const measured = measuredPreference(followupCard);
      if (note && ["BUS_STOP", "STATION_ACCESS"].includes(measured)
          && !contextAnswer && (supplied.maxWalkMinutes == null || /번|호선|동해선/.test(note))) {
        setError(measured === "BUS_STOP" ? "버스 노선 번호 하나를 알려주세요. 예를 들어 1003번이에요."
          : "부산 1호선, 부산 2호선, 동해선 중 하나를 알려주세요.");
        return;
      }
      const context = preferenceContextCode(followupCard.id, contextAnswer);
      if (unscoredContexts.has(context)) maxWalkMinutes = null;
    } else if (note && supplied.maxWalkMinutes == null && confirmedMinutes == null) {
      interpretReply(note, "walking");
      return;
    }
    dismissCommuteReply();
    setError("");
    advancePreferenceFollowups({ ...environmentFollowup, replies: [...replies, {
      id: followupCard.id,
      maxWalkMinutes,
      contextAnswer,
      note: [pendingContext?.note, note].filter(Boolean).join(" · ") || existing.note,
    }] });
  }

  function previousPreferenceFollowup() {
    dismissCommuteReply();
    const { order, replies, pendingContext } = environmentFollowup;
    if (editingSinglePreference && !pendingContext) {
      onFlowChange({ reviewIndex: null, environmentFollowup: null, selected: null, focus: false });
      return;
    }
    if (pendingContext) {
      onFlowChange({ environmentFollowup: { ...environmentFollowup, pendingContext: undefined } });
      return;
    }
    if (replies.length > 0) {
      onFlowChange({ environmentFollowup: { ...environmentFollowup, replies: replies.slice(0, -1), pendingContext: undefined } });
      return;
    }
    const restored = mergeParkCards(environmentFollowup.allOrder ?? order);
    const previousKeys = restored.filter(card => !card.custom).map(card => card.id);
    setSelectedPreferences(previousKeys);
    setSelectedGroupIds([...new Set([...groupsForPreferences(previousKeys), ...restored.map(card => card.groupId).filter(Boolean)])]);
    setPreferenceGroupIndex(0);
    setPreferenceNotes(Object.fromEntries(restored.filter(card => card.detail).map(card => [card.id, card.detail])));
    setCustomPreferenceCards(restored.filter(card => card.custom).map(card => ({
      label: card.label, groupId: card.groupId, selected: true,
    })));
    setPreferencePhase("rank");
    setPreferencePicking(true);
    setPreferenceOrder(restored.filter(card => card.ranked !== false && rankingPreference(card)).slice(0, maxPriorityItems).map(card => card.id));
    onFlowChange({ environmentFollowup: null });
  }

  function savePreferences(ordered, details = []) {
    ordered = mergeParkCards(ordered);
    details = details.filter(detail => detail.id !== "RUNNING_ROUTE");
    const custom = ordered.filter(card => card.custom).map(card => card.label);
    const preferences = [...new Set(ordered.map(rankingPreference).filter(Boolean))];
    const answered = new Set(details.map(detail => detail.id));
    const notes = ordered.filter(card => measuredPreference(card) && !answered.has(card.id))
      .map(card => {
        const previous = environmentPreferenceOrder.find(item => item.id === card.id);
        const remembered = previous && previous.detail === card.detail
          ? environmentPreferenceDetails.find(detail => detail.id === card.id) : null;
        return remembered ?? (card.detail ? knownPreferenceDetails(card, card.detail) : null);
      }).filter(Boolean);

    setPreferencePicking(false);
    onFlowChange({
      savedAnswers: [...answers, preferences],
      customEnvironmentPreferences: custom,
      environmentPreferenceOrder: ordered,
      environmentPreferenceDetails: [...details, ...notes],
      environmentFollowup: null,
      reviewIndex: null,
      selected: null,
      focus: false,
    });
  }

  function edit(index) {
    dismissCommuteReply();
    const remaining = questionOrder.slice(0, questionOrder.indexOf(index));
    setSentAnswers(previous => Object.fromEntries(Object.entries(previous).filter(([key]) => remaining.includes(Number(key)))));
    setPreferenceMessages([]);
    if (index === step.city) clearWorkplaceSearch();
    setNightWalkOpen(false);
    if ([step.city, step.mode, step.range].includes(index)) setCoordinatorContinued(false);
    setCommuteDraft({});
    onFlowChange({ reviewIndex: index, environmentFollowup: null, selected: null, showConditions: false, focus: false });
  }

  function editSinglePreference(card) {
    dismissCommuteReply();
    const editableCard = { ...card, detail: undefined };
    onFlowChange({
      reviewIndex: step.environment,
      environmentFollowup: {
        order: [editableCard],
        allOrder: environmentPreferenceOrder.map(item => item.id === card.id ? editableCard : item),
        replies: [],
        editingId: card.id,
      },
      selected: null,
      showConditions: false,
      focus: false,
    });
  }

  function nextReviewedStep() {
    const laterSteps = questionOrder.slice(questionOrder.indexOf(reviewIndex) + 1);
    const nextIndex = laterSteps.find(index => index === monthlyCostStep ? monthlyCostLimitWon != null : savedAnswers[index] != null);
    onFlowChange({ reviewIndex: nextIndex ?? null });
  }

  function conditionSummary(index) {
    if (index === step.city && centumOnly) return stepAnswer(index)?.workplaceName ?? centumWorkplace.name;
    if (index === step.environment && environmentPreferenceOrder.length) {
      return environmentPreferenceOrder.map(card => card.label).join(" · ");
    }
    return displayAnswer(index, stepAnswer(index));
  }

  function restart() {
    setSearchAreaCode("ALL");
    setSkipSavedHousing(false);
    setPreferencePicking(false);
    setPreferenceMessage("");
    setMinutesTarget(null);
    setFollowupPrompt("");
    setSentAnswers({});
    setPreferenceMessages([]);
    dismissCommuteReply();
    clearWorkplaceSearch();
    setNightWalkOpen(false);
    setSearchOutsideSavedRegion(false);
    setInput("");
    setCommuteDraft({});
    setChosenSavedRoom(null);
    setCoordinatorContinued(false);
    onFlowChange({ started: true, savedAnswers: [], aiCommuteInputs: {}, housingAiReply: null, customEnvironmentPreferences: [],
      environmentPreferenceOrder: [], environmentPreferenceDetails: [], environmentFollowup: null,
      reviewIndex: null, selected: null, showConditions: false, focus: false,
      monthlyCostLimitWon: null, monthlyCostSkipped: false });
  }

  function select(name) {
    const focusCandidate = Boolean(done && name);
    if (name === selected && focus === focusCandidate) return;
    if (name && name !== selected) recordRecentRegion(name, "maru");
    onFlowChange({ selected: name, focus: focusCandidate }, !done || name === selected);
  }

  function currentSearchTitle() {
    if (done) {
      if (!centumOnly || result.status === "ready") {
        return rows.length ? `동네 ${rows.length}곳 비교 결과` : "조건에 맞는 동네가 없어요";
      }
      switch (result.status) {
        case "loading": return "집과 생활 조건에 맞는 동네를 찾는 중";
        case "question": return "동네를 비교할 추가 조건 확인";
        case "busy": return "동네 추천 요청이 밀려 있어요";
        case "error": return "동네 추천 결과를 불러오지 못했어요";
        default: return "동네 추천에 필요한 조건 확인";
      }
    }
    if (questionIndex === step.city) {
      if (!centumOnly) return "이사할 지역 선택";
      if (searchingWorkplace) return "근무지 주소를 찾는 중";
      if (workplaceOptions.length) return `찾은 근무지 ${workplaceOptions.length}곳에서 선택`;
      return workplaceTurn?.reply ? "근무지 주소 다시 확인" : "출근할 근무지 찾기";
    }
    if (primaryGate || isCommuteQuestion) {
      const travelMode = (combineCommute && commuteDraft.mode) || selectedMode;
      const limit = (combineCommute && commuteDraft.range) || selectedRange;
      if (primaryGate || (travelMode && limit)) {
        const distance = limit?.unit === "km";
        const bounds = limit ? `${distance ? "직선거리" : "편도"} ${limit.value}${limit.unit} 이내` : "";
        if (coordinator.status === "loading") {
          return [travelMode, bounds, "출근 가능한 동네를 찾는 중"].filter(Boolean).join(" · ");
        }
        if (coordinator.status === "ready") {
          return coordinator.rows.length ? `출퇴근 후보 동네 ${coordinator.rows.length}곳 비교` : "출퇴근 조건에 맞는 동네가 없어요";
        }
        if (["error", "stale"].includes(coordinator.status)) return "출퇴근 후보를 불러오지 못했어요";
        if (coordinator.status === "needs_confirmation") return "동네 검색에 사용할 출퇴근 조건 확인";
        if (primaryGate) return "출퇴근 후보를 찾기 위한 조건 확인";
      }
      if (travelMode && !limit) return `${travelMode}로 출근할 수 있는 편도 시간 선택`;
      if (limit && !travelMode) return "출근할 때 이용할 교통수단 선택";
      if (combineCommute) return "출근 가능한 동네 찾기 · 교통수단과 시간 선택";
    }
    switch (questionIndex) {
      case step.mode: return "출근할 때 이용할 교통수단 선택";
      case step.range: return "근무지까지 허용할 통근 범위 선택";
      case step.arrival: return "출근 시간대의 도착 조건 선택";
      case step.lease: return housingReview ? "저장한 집 조건 확인" : "찾을 집의 전세·월세 선택";
      case step.building: return "찾을 건물 유형 선택";
      case step.room: return "원하는 방 구조 선택";
      case step.budget: return type === "월세" ? "찾을 집의 월세 한도 선택" : "전세 보증금 한도 선택";
      case step.deposit: return "월세 매물의 보증금 한도 선택";
      case monthlyCostStep: return type === "월세" ? "월세와 관리비를 합친 한도 선택" : "월 관리비 한도 선택";
      case step.environment:
        if (showHousingListingChoices) return "매물을 살펴볼 동네 선택";
        if (followupCard) return `${followupCard.label} 세부 조건 확인`;
        if (rankingPreferences) return "중요한 생활 조건부터 순서 정하기";
        if (choosingDetails && activePreferenceGroup) return `${activePreferenceGroup.label} 세부 조건 선택`;
        return "집 주변에 원하는 생활환경 선택";
      default: return "동네 검색 조건 확인";
    }
  }

  const selectionOnly = (done && result.status !== "question") || primaryGate || (showPreferencePicker && (rankingPreferences || fadingPreferences))
    || followupQuestion?.kind === "criteriaNotice";
  const composerDisabled = Boolean(selectionOnly || searchingWorkplace || coordinatorBusy || commuteReply?.status === "loading"
    || (showPreferencePicker && preferenceSuggestion && !minutesTarget));
  const composerPlaceholder = selectionOnly ? "위 대화에서 원하는 항목을 골라주세요"
    : (done && result.status === "question") || followupQuestion?.kind === "defaultWalking" ? "도보 시간을 적어주세요"
    : minutesTarget ? "도보 시간 입력 · 예: 12분 또는 기본"
    : showPreferencePicker ? (noteTarget ? criterionLabel(noteTarget) + "에 바라는 조건" : "예: 집에서 걸어서 갈 수 있는 공원")
    : housingReview?.confirmed ? "예: 그대로 해줘, 보증금만 800만 원으로 낮춰줘"
    : followupQuestion?.placeholder ?? question?.placeholder;
  const preferenceTranscript = preferenceMessages.length > 0 && (isPreferenceQuestion || done) && (
    <ol className="maru-chat-transcript" aria-label="생활환경 대화">
      {preferenceMessages.map(({ text, reply }, index) => <li key={index} className="maru-chat-exchange"
        ref={index === preferenceMessages.length - 1 ? preferenceExchangeRef : null}>
        <div className="maru-chat-user" role="group" aria-label="나"><p>{text}</p></div>
        <div className="maru-question maru-chat-bubble" role="group" aria-label="마루"><p>{reply}</p></div>
      </li>)}
    </ol>
  );
  const History = done ? "details" : "div";

  return <section className="maru-flow maru-chat" aria-label="맞춤 분석">
    <style>{maruChatStyles}</style>
    {!started ? <div className="maru-welcome">
      <div className="maru-entrance"><span className="maru-door" aria-hidden="true" />
        <img src={maruImage} alt="비버 마루" />
      </div>
      <div className="maru-welcome-copy"><small>마루</small><h1>안녕하세요, 마루예요!</h1>
        <p>어디로 이사하시나요? 새 직장 근처에서 살 만한 동네를 같이 찾아봐요.</p>
        <p>통근 조건과 집 예산에 맞는 동네를 찾고, 공원·편의점 같은 생활환경 선호까지 반영해 추천해요.</p>
        <button type="button" className="maru-primary cta-button" onClick={() => onFlowChange({ started: true })}>자, 그럼 시작해볼까요?</button>
      </div>
    </div> : <div className={"maru-layout" + (done ? " maru-results-layout" : "") + (done && centumOnly ? " maru-comparison-layout" : "")}>
      <aside className="maru-conversation" aria-label="마루와 대화">
        <header className="maru-task-progress">
          <img className="maru-task-avatar" src={maruImage} alt="비버 마루" />
          <div className="maru-task-heading" aria-live="polite" aria-atomic="true">
            <h2>{currentSearchTitle()}</h2>
            <small>조건 입력 <strong>{progressPercent}%</strong></small>
          </div>
          <progress aria-label="동네 찾기 조건 입력률" value={progressPercent} max={100} />
          {editableTopics.length > 0 && <details key={progressTopic}>
            <summary>입력한 조건 수정</summary>
            <div>{editableTopics.map(([topic, label, editIndex]) =>
              <button type="button" key={topic} onClick={() => edit(editIndex)}>{label} 수정</button>)}</div>
          </details>}
        </header>
        <div ref={conversationRef} className="maru-chat-thread" role="region" aria-label="마루 대화 내역" tabIndex={0}><div className="maru-chat-body">
        {showGreeting && (
          <div className="maru-chat-opening" aria-label="마루 소개" role="group">
            <div className="maru-question maru-chat-bubble">
              <p>{greetingName ? greetingName + ", 안녕하세요! 마루예요." : "안녕하세요! 마루예요."} 통근과 집 조건을 확인하고, 생활환경까지 맞는 동네를 찾아볼게요.</p>
            </div>
          </div>
        )}
        {demoScenario && !city && <div className="maru-lh"><strong>서울에서 부산으로 이사하는 발표 예시</strong></div>}
        <History>
        {done && <summary className="maru-history-summary">입력한 조건과 대화 보기</summary>}
        {(visibleSteps.length > 0 || visibleFollowups.length > 0) &&
          <ol className="maru-chat-transcript" aria-label="입력한 조건과 마루의 답변">
            {visibleSteps.map(index => {
              const answer = stepAnswer(index);
              const aiInput = aiCommuteInputs[index];
              const workplacePrompt = index === step.city && workplaceOptions.some(option => option.city.workplaceName === answer?.workplaceName)
                ? workplaceTurn.text : null;
              const original = index === step.lease && housingAiReply ? null : sentAnswers[index];
              const label = workplacePrompt ?? original ?? aiInput?.message ?? (index === step.city && centumOnly ? conditionSummary(index)
                : index === step.environment && environmentPreferenceOrder.length
                  ? environmentPreferenceOrder.map(card => card.label).join(" · ")
                  : displayAnswer(index, answer));
              return <li key={index} className="maru-chat-exchange">
                <div className="maru-chat-user" role="group" aria-label="나"><p>{label}</p></div>
                <div className="maru-question maru-chat-bubble" role="group" aria-label="마루">
                  <p>{maruAcknowledgement(index, answer, type, environmentPreferenceOrder)}</p>
                </div>
              </li>;
            })}
            {visibleFollowups.map(detail => {
              const card = (environmentFollowup?.order ?? environmentPreferenceOrder).find(item => item.id === detail.id);
              if (!card || !detail.note) return null;
              return <li key={detail.id} className="maru-chat-exchange">
                <div className="maru-chat-user" role="group" aria-label="나"><p>{detail.note}</p></div>
                <div className="maru-question maru-chat-bubble" role="group" aria-label="마루"><p>{detail.maxWalkMinutes != null
                  ? `주거 기준점 중 도보 ${detail.maxWalkMinutes}분 이내에 닿는 비율을 비교할게요.`
                  : unscoredContexts.has(preferenceContextCode(detail.id, detail.contextAnswer))
                    ? "이 조건은 아직 동네별로 확인할 자료가 없어서 점수에서는 빼고 참고로 남겨둘게요."
                    : "알려주신 조건은 함께 메모해 둘게요."}</p></div>
              </li>;
            })}
          </ol>}
        {housingAiReply && stepAnswer(step.lease) != null &&
          <div className="maru-chat-exchange">
            <div className="maru-chat-user" role="group" aria-label="나"><p>{housingAiReply.prompt}</p></div>
            <div className="maru-question maru-chat-bubble" role="group" aria-label="마루"><p>{housingAiReply.text}</p></div>
          </div>}
        </History>
        {!preferencePicking && preferenceTranscript}
        <div ref={currentTurnRef} className="maru-chat-current">
        {followupCard && followupPrompt && !showLiveReply &&
          <div className="maru-chat-user" role="group" aria-label="나"><p>{followupPrompt}</p></div>}
        {sentAnswers[questionIndex] && !visibleSteps.includes(questionIndex) && !showLiveReply &&
          <div className="maru-chat-user" role="group" aria-label="나"><p>{sentAnswers[questionIndex]}</p></div>}
        {centumOnly && city && !done && (isCommuteQuestion || primaryGate) &&
          <CoordinatorCommutePanel result={coordinator} selected={selected} onSelect={select}
            onContinue={() => setCoordinatorContinued(true)}
            onFindListings={onFindListings ? row => onFindListings(listingSearchFor(row, true)) : null}
            onEdit={() => edit(step.range)} />}
        {done ? <>
          {centumOnly ? <>
            {/* 결론(마루의 분석 요약)을 먼저 보여주고 그 아래에 근거가 되는 후보 목록을 둡니다. */}
            {result.status === "ready" && <ServerRecommendationReason rows={rows} environmentOrder={environmentPreferenceOrder}
              onRetry={result.retry} onEdit={() => edit(step.range)} graphExplanation={result.graphExplanation} />}
            {result.status === "question" && <section className="maru-question maru-chat-bubble" aria-label="마루 후속질문">
              <h2>{result.pending.question.question}</h2>
              <div className="maru-actions maru-choices">
                {result.pending.question.choices.map(minutes => <button type="button" key={minutes}
                  onClick={() => result.answer(minutes)}>{minutes}분 이내</button>)}
                <button type="button" onClick={() => result.answer("skip")}>건너뛰기</button>
              </div>
            </section>}
            {unscoredEnvironmentCards.length > 0 &&
              <p role="status">현재 점수 미반영 · {unscoredEnvironmentCards.map(card => card.label).join(", ")}. 동네별 비교 자료가 필요한 항목이에요.</p>}
            {result.status !== "question" && <FinalCandidateList result={result} type={type} selected={selectedRow?.name} onSelect={name => {
              select(name);
              if (window.matchMedia("(max-width: 820px)").matches) {
                requestAnimationFrame(() => document.querySelector(".maru-stage .maru-result-detail")?.scrollIntoView({ block: "start" }));
              }
            }} environmentOrder={environmentPreferenceOrder}
              onEditPreferences={() => edit(step.environment)}
              onEdit={() => edit(!supportedRoom(answers[step.room]) ? step.room : final === null ? step.environment : step.range)} />}
            {result.status === "ready" && <section className="maru-result-summary maru-preference-edit-panel" aria-label="생활조건 수정 및 추가">
              <header>
                <div><h2>생활조건 수정·추가</h2><p>조건을 바꾸면 통근·주택 조건은 유지하고 동네 순위를 다시 분석해요.</p></div>
                <button type="button" onClick={() => edit(step.environment)}>카드 수정·추가</button>
              </header>
              {environmentPreferenceOrder.length === 0 ? <p>선택한 생활조건이 없어요.</p> :
                <ul>{environmentPreferenceOrder.map(card => {
                  const detail = environmentPreferenceDetails.find(item => item.id === card.id);
                  const key = measuredPreference(card);
                  const context = detail?.contextAnswer;
                  const needsWalk = key && !unscoredContexts.has(preferenceContextCode(card.id, context));
                  const target = final?.maxWalkMinutes?.[key] ?? defaultWalkTarget(key);
                  return <li key={card.id}>
                    <div><strong>{card.label}</strong>
                      <small>{[card.ranked !== false && rankingPreference(card) ? "우선순위 반영" : null,
                        context, needsWalk ? "최대 도보 " + target + "분" : null,
                        !needsWalk && !context && card.detail ? card.detail : null].filter(Boolean).join(" · ")}</small>
                    </div>
                    {key && <button type="button" aria-label={card.label + " 세부 조건 수정"}
                      onClick={() => editSinglePreference(card)}>세부 조건 수정</button>}
                  </li>;
                })}</ul>}
            </section>}
          </> : <>
            <DemoRecommendationReason winner={winner} answers={answers} />
            <CandidateList rows={rows} mode={mode} type={type} done selected={selected} onSelect={select} onEditRange={() => edit(step.range)} inConversation />
          </>}
          {!centumOnly && saveSelected && <button type="button" className="maru-primary" onClick={saveSelected}>
            {selectedRow.name}을 이사계획에 저장
          </button>}
          {demoScenario && selectedRow && !canSave && <p className="maru-reason">이 동네의 상세 정보도 볼 수 있어요. 집 비교와 계약서 시연은 우동에서 이어져요.</p>}
        </> : !primaryGate && question && <>
          {showNightWalkGuide && <details className="maru-question maru-chat-bubble maru-night-walk-guide">
            <summary>{matchedCommuteNames.length ? `통근 후보 ${matchedCommuteNames.length}곳 · 밤길 안내`
              : "통근 후보와 밤길 안내"}</summary>
            {matchedCommuteNames.length > 0 ? <>
              <p>{mode} 기준 {range.unit === "km" ? "직선거리 " + range.value + "km" : "편도 " + range.value + "분"} 안에 들어오는 동네는 <strong>{matchedCommuteNames.join("·")}</strong>이에요.</p>
              {nightWalkChecks.length > 0 && <p>지도에 CCTV와 보안등 현황도 함께 표시했어요. 동네 순위에는 반영하지 않아요.</p>}
              {city.searchAreaCode && <p>{mode === "자차"
                ? "근무지에 가까운 최대 5곳의 자동차 경로를 조회했어요."
                : "근무지에 가까운 최대 10곳의 대중교통 경로를 조회하고, 통근 조건과 시간을 기준으로 최대 5곳을 추렸어요."}</p>}
            </> : result.status === "ready" ? <p>입력한 통근 조건을 충족하는 동네를 아직 확인하지 못했어요.</p>
              : ["error", "busy"].includes(result.status) ? <p>지금은 통근시간을 조회하지 못했어요. 지도의 후보 위치와 밤길 정보는 참고로 볼 수 있어요.</p>
              : <p>{mode}로 출근할 때, 입력한 편도 조건에 들어오는 동네를 확인하고 있어요.</p>}
            {unverifiedCommuteNames.length > 0 &&
              <p><strong>{unverifiedCommuteNames.join("·")}</strong>은 통근시간을 추가로 확인해야 해요.</p>}
            <div className="maru-safemap-link">
              <a href={safemapUrl} target="_blank" rel="noreferrer">생활안전지도에서 범죄주의구간 보기 ↗</a>
              <small>지도 위쪽에서 확인할 동네를 검색하고 왼쪽 '치안안전'에서 '범죄주의구간'을 켜 보세요.</small>
            </div>
          </details>}
          <div className="maru-turn-card">
            <div className="maru-chat-question" key={followupCard ? followupCard.id + "-" + followupQuestion.kind : questionIndex} aria-live="polite">
              <div className="maru-question maru-chat-bubble" role="group" aria-label="마루">
                <h2>{followupCard ? followupQuestion.title
                  : housingReview ? "저장된 주택 조건으로 찾아볼까요?"
                  : isPreferenceQuestion ? "이제 동네에서 어떻게 지내고 싶은지 알려주세요" : question.title}</h2>
                <p>{followupCard ? followupQuestion.description ?? (followupQuestion.kind === "walking"
                  ? "시설까지 걸어가는 시간이에요. 건너뛰면 기본 목표 " + defaultWalkTarget(measuredPreference(followupCard)) + "분으로 비교해요."
                  : "선택하거나 원하는 조건을 적어주세요. 도보 한도를 함께 적지 않으면 기본 시간으로 비교해요.")
                  : housingReview ? housingReview.confirmed ? "이 조건으로 계속하거나 아래에서 다시 고를 수 있어요."
                  : "저장된 조건을 참고하고, 필요한 조건은 아래 질문에서 골라주세요."
                  : isPreferenceQuestion ? "생활환경까지 분석하거나, 지금 정한 주택 조건으로 매물을 찾아볼 수 있어요."
                  : centumOnly && answers.length === step.room ? "선호하는 방 구조를 하나 골라주세요."
                  : centumOnly && questionIndex === step.building ? "개별 매물을 볼 때 확인할 건물 유형이에요." : question.description}</p>
              </div>
              {combineCommute && <>
                <strong>교통수단</strong>
                <div className="maru-choices" role="group" aria-label="교통수단">
                  {["자차", "버스", "지하철", "버스+지하철"].map(choice => <button type="button" key={choice}
                    aria-pressed={(commuteDraft.mode ?? selectedMode) === choice} disabled={coordinatorBusy}
                    onClick={() => chooseCommuteOption({ mode: choice })}>
                    {choice}
                  </button>)}
                </div>
                <strong>편도 통근 상한</strong>
                <div className="maru-choices" role="group" aria-label="편도 통근 상한">
                  {[20, 30, 45, 60].map(minutes => <button type="button" key={minutes}
                    aria-pressed={(commuteDraft.range ?? selectedRange)?.value === minutes} disabled={coordinatorBusy}
                    onClick={() => chooseCommuteOption({ range: { value: minutes, unit: "분" } })}>
                    {minutes === 60 ? "1시간" : minutes + "분"}
                  </button>)}
                </div>
              </>}
              {centumOnly && questionIndex === step.city && <>
                {savedWorkplace && <div className="maru-choices">
                  <p>저장된 근무 지역 <strong>{savedWorkplace}</strong></p>
                  <button type="button" onClick={() => {
                    clearWorkplaceSearch();
                    setError("");
                    setSearchOutsideSavedRegion(value => !value);
                  }}>{workplaceSearchRegion ? "다른 지역에서 검색" : "저장 지역에서 검색"}</button>
                </div>}
                <details className="maru-workplace-scope">
                  <summary>집을 찾을 지역 좁히기 (선택) · <strong>{searchAreaLabel}</strong></summary>
                  <div className="maru-choices" role="group" aria-label="집을 찾을 지역">
                    <label>시·도{" "}
                      <select value={searchProvinceCode} onChange={event => {
                        setDistrictResponse(null);
                        setSearchAreaCode(event.target.value);
                      }}>
                        <option value="ALL">지역 제한 없음</option>
                        {Object.entries(searchProvinces).sort((a, b) => a[1].localeCompare(b[1], "ko"))
                          .map(([code, name]) => <option key={code} value={code}>{name}</option>)}
                      </select>
                    </label>
                    {searchProvinceCode !== "ALL" && <label>시·군·구{" "}
                      <select value={searchAreaCode.length === 5 ? searchAreaCode : searchProvinceCode}
                        onChange={event => setSearchAreaCode(event.target.value)}
                        disabled={!currentDistrictResponse || currentDistrictResponse.failed}>
                        <option value={searchProvinceCode}>시·도 전체</option>
                        {searchAreaCode.length === 5 && !Object.hasOwn(searchDistricts, searchAreaCode) &&
                          <option value={searchAreaCode}>이전에 선택한 지역</option>}
                        {Object.entries(searchDistricts).sort((a, b) => a[1].localeCompare(b[1], "ko"))
                          .map(([code, name]) => <option key={code} value={code}>{name}</option>)}
                      </select>
                    </label>}
                    {currentDistrictResponse?.failed && <small role="status">시·군·구 목록을 불러오지 못했어요. 시·도 범위로 검색할 수 있어요.</small>}
                  </div>
                </details>
              </>}
              {editingSinglePreference && followupCard && <p>
                기존 {followupCard.label} 조건 · {(() => {
                  const detail = environmentPreferenceDetails.find(item => item.id === followupCard.id);
                  return [detail?.contextAnswer, detail?.maxWalkMinutes != null && "최대 도보 " + detail.maxWalkMinutes + "분"]
                    .filter(Boolean).join(" · ") || "기본 기준";
                })()}
              </p>}
              {followupCard?.detail && <p>미리 알려주신 조건 · {followupCard.detail}</p>}
              {housingReview && <Facts items={housingReview.items} />}
              {housingReview?.issue && <p>저장된 {housingReview.issue} 정보가 부족해서 아래 질문으로 이어서 확인할게요.</p>}
              {housingReview && !housingReview.issue && housingReview.roomChoices.length > 0 &&
                <div className="maru-housing-choice" role="group" aria-label="이번에 비교할 방 구조">
                  <small>저장된 방 구조가 {housingReview.roomChoices.length}개예요. 이번 비교에 쓸 구조를 하나 골라주세요.</small>
                  <div className="maru-choices">{housingReview.roomChoices.map(room => <button type="button" key={room}
                    aria-pressed={housingReview.room === room}
                    onClick={() => setChosenSavedRoom(room)}>{room}</button>)}</div>
                </div>}
              {reusableSavedHousing && <div className="maru-actions">
                {housingReview.confirmed && <button type="button" className="maru-primary"
                  onClick={() => { dismissCommuteReply(); acceptSavedHousingConditions(); }}>
                  저장된 주택 조건으로 계속
                </button>}
                {housingReview.confirmed && <button type="button"
                  onClick={() => { dismissCommuteReply(); acceptSavedHousingConditions({}, null, false, true); }}>
                  건물 유형·월 지출 한도 추가
                </button>}
                <button type="button" onClick={() => { dismissCommuteReply(); setSkipSavedHousing(true); }}>
                  새 조건으로 입력하기
                </button>
              </div>}
              {reviewIndex !== null && <p><strong>이전에 입력한 답변</strong> · {displayAnswer(
                reviewIndex, reviewIndex === monthlyCostStep ? monthlyCostLimitWon : savedAnswers[reviewIndex],
              )}</p>}
            </div>
            {!followupCard && !reusableSavedHousing && <div className="maru-actions maru-choices">
              {showPreferencePicker ? (
                <div className="maru-analysis-choices" role="group" aria-label="다음 검색 방식">
                  <button type="button" className="maru-primary" onClick={() => {
                    setShowHousingListingChoices(false);
                    setPreferencePicking(true);
                  }} disabled={preferencePicking}><strong>생활환경 선호 고르기</strong><small>생활방식까지 반영해 동네 순위를 비교해요.</small></button>
                  {(onSaveNeighborhood || onFindListings) && <button type="button" aria-expanded={showHousingListingChoices} aria-controls={showHousingListingChoices ? "maru-housing-listing-choices" : undefined}
                    onClick={() => { setShowHousingListingChoices(value => !value); setPreferencePicking(false); clearPreferenceSuggestion(); }}>
                    <strong>주택 조건으로만 매물 찾기</strong><small>생활환경 분석을 건너뛰고 예산과 주택 유형에 맞는 매물을 찾아요.</small></button>}
                </div>
              ) : <>
                {question.choices.map(choice => (
                  <button type="button" key={choice} disabled={coordinatorBusy} onClick={() => { dismissCommuteReply(); submit(choice); }}>{choice}</button>
                ))}
                {questionIndex === monthlyCostStep && <button type="button" onClick={() => {
                  setInput("");
                  setError("");
                  onFlowChange({ monthlyCostLimitWon: null, monthlyCostSkipped: true,
                    reviewIndex: null, selected: null, showConditions: false, focus: false });
                }}>한도 없이 계속</button>}
              </>}
            </div>}
            {followupCard && <>
              {followupQuestion.choices && <div className="maru-choices">
                {followupQuestion.choices.map(choice => <button type="button" key={choice}
                  disabled={commuteReply?.status === "loading"} onClick={() => savePreferenceFollowup(choice)}>
                  {choice}
                  {followupQuestion.kind === "context" && unscoredContextChoice(followupCard.id, choice) &&
                    <small style={{ display: "block" }}>확인할 자료가 없어 점수 미반영</small>}
                </button>)}
              </div>}
              <div className="maru-actions maru-choices">
                <button type="button" onClick={previousPreferenceFollowup}>
                  {editingSinglePreference && !environmentFollowup.pendingContext ? "기존 결과로 돌아가기"
                    : environmentFollowup.pendingContext || environmentFollowup.replies.length ? "이전 선호 질문" : "우선순위로 돌아가기"}
                </button>
                {followupQuestion.kind === "defaultWalking" ? <>
                  <button type="button" onClick={() => onFlowChange({ environmentFollowup: {
                    ...environmentFollowup,
                    pendingContext: { answer: "집에서 바로 갈 수 있게" },
                  } })}>시간 바꾸기</button>
                  <button type="button" className="maru-primary"
                    onClick={() => savePreferenceFollowup("집에서 바로 갈 수 있게", followupQuestion.minutes)}>
                    {followupQuestion.minutes}분으로 계속
                  </button>
                </> : followupQuestion.kind === "criteriaNotice" ? (
                  <button type="button" className="maru-primary" onClick={() => savePreferenceFollowup("")}>계속</button>
                ) : <button type="button" onClick={() => savePreferenceFollowup("")}>건너뛰기</button>}
              </div>
            </>}
          </div>
          {questionIndex === step.city && workplaceTurns.length > 0 &&
            <ol className="maru-chat-transcript" aria-label="근무지 검색 대화">
              {workplaceTurns.map(turn => <li key={turn.id} className="maru-chat-exchange"
                ref={turn === workplaceTurn ? workplaceTurnRef : null}>
                <div className="maru-chat-user" role="group" aria-label="나"><p>{turn.text}</p></div>
                <div className="maru-question maru-chat-bubble" role="group" aria-label="마루">
                  <p role="status">{turn.reply ?? "근무지를 찾고 있어요."}</p>
                  {turn === workplaceTurn && workplaceOptions.length > 0 &&
                    <div className="maru-workplace-results" role="group" aria-label="근무지 검색 결과">
                      {workplaceOptions.map(option => <button type="button" key={option.label}
                        onClick={() => confirmWorkplace(option.city)}>{option.label}</button>)}
                    </div>}
                </div>
              </li>)}
            </ol>}
          {showPreferencePicker && showHousingListingChoices &&
            <section id="maru-housing-listing-choices" className="maru-question maru-chat-bubble" aria-label="주택 조건 매물 검색 지역">
              <h2>어느 동네의 매물을 찾아볼까요?</h2>
              <p>예산과 주택 조건을 적용할 동네를 선택해 주세요.</p>
              {result.status === "loading" && <Skeleton variant="choice" label="통근 후보를 확인하고 있어요." />}
              {["error", "busy"].includes(result.status) && <button type="button" onClick={result.retry}>후보 다시 조회</button>}
              {result.status === "ready" && (housingListingRows.length
                ? <div className="maru-choices">{housingListingRows.map(row => <button type="button" key={row.regionCode}
                  onClick={() => onSaveNeighborhood ? saveNeighborhood(row, true) : onFindListings(listingSearchFor(row, true))}>
                  {row.name} · {row.status === "NEEDS_REVIEW" ? "통근 미확인" : commuteTimeLabel(row)} · 추천 매물 보기
                </button>)}</div>
                : <><p>통근 조건에 맞는 후보가 없어요.</p><button type="button" onClick={() => edit(step.range)}>통근 조건 수정</button></>)}
            </section>}
          {showPreferencePicker && preferencePicking && (
            <section ref={preferencePanelRef} className="maru-preference-picker" aria-labelledby="maru-preference-title">
              <div className="maru-actions" style={{ justifyContent: "space-between", alignItems: "center" }}>
                <h2 id="maru-preference-title">
                  {rankingPreferences ? "생활환경 우선순위 정하기"
                    : choosingGroups ? "동네를 고를 때 무엇이 중요해요?" : activePreferenceGroup?.title}
                </h2>
                {rankingPreferences && <small role="status">우선순위 {preferenceOrder.length} / {maxPriorityItems}개</small>}
                <button type="button" onClick={() => { setPreferencePicking(false); clearPreferenceSuggestion(); setPreferenceMessage(""); setPreferenceNoteTarget(""); setInput(""); }}>닫기</button>
              </div>
              <p>{rankingPreferences ? "특히 중요한 항목을 최대 3개 골라주세요. 나머지도 같은 비중으로 비교해요."
                : choosingGroups ? "관심 있는 생활환경을 최대 " + maxPreferenceGroups + "개 골라주세요."
                : "필요한 항목을 여러 개 고를 수 있어요."}</p>
              {choosingDetails && selectedPreferenceGroups.length > 0 && <div className="maru-group-progress">
                <div role="progressbar" aria-label="생활선호 세부 항목 진행"
                  aria-valuemin={0} aria-valuemax={selectedPreferenceGroups.length} aria-valuenow={preferenceGroupIndex + 1}
                  aria-valuetext={`전체 ${selectedPreferenceGroups.length}개 중 ${preferenceGroupIndex + 1}번째`}>
                  {selectedPreferenceGroups.map((group, index) => <span key={group.id}
                    data-state={index < preferenceGroupIndex ? "complete" : index === preferenceGroupIndex ? "current" : "pending"} />)}
                </div>
                <small>{selectedPreferenceGroups.map((group, index) => <span key={group.id}
                  aria-current={index === preferenceGroupIndex ? "step" : undefined}>{group.label}</span>)}</small>
              </div>}
              {choosingGroups && <p role="status">{selectedGroupIds.length}개 선택됨</p>}
              {choosingGroups && referenceOnlyGroups.length > 0 && <p>
                {referenceOnlyGroups.map(group => "‘" + group.label + "’").join(", ")}은 점수에는 반영하지 않고, 결과 화면에서 참고 정보로 보여드려요.
              </p>}
              {(!choosingGroups || itemsOverLimit || customDraftExceedsLimit) && <p role="status">
                {!choosingGroups && `전체 세부 항목 ${selectedCards.length}/${maxPreferenceItems}개 선택 `}
                {itemsOverLimit && "계속하려면 세부 항목을 줄여주세요. "}
                {customDraftExceedsLimit && "직접 입력을 추가하려면 기존 항목을 하나 해제해 주세요."}
              </p>}
              <div className="maru-choices maru-preference-grid">
                {choosingGroups && preferenceGroups.map(group => (
                  <button type="button" key={group.id} aria-pressed={selectedGroupIds.includes(group.id)}
                    disabled={groupLimitReached && !selectedGroupIds.includes(group.id)}
                    onClick={() => togglePreferenceGroup(group)}>
                    {group.label}
                  </button>
                ))}
                {visiblePreferenceCards.map(card => {
                  const priority = rankingPreferences ? preferenceOrder.indexOf(card.id) + 1 : 0;
                  const name = card.label + (card.custom ? " 직접 입력" : "");
                  const measured = measuredPreference(card);
                  const savedDetail = environmentPreferenceDetails.find(item => item.id === card.id);
                  const knownWalk = knownPreferenceDetails(card, card.detail).maxWalkMinutes ?? savedDetail?.maxWalkMinutes;
                  const walkingLabel = measured && (knownWalk != null ? `도보 ${knownWalk}분 이내` : "기본 도보 기준");
                  return <button type="button" key={card.id}
                    aria-pressed={rankingPreferences ? priority > 0 : card.selected}
                    aria-label={priority ? priority + "순위 " + name : name}
                    disabled={fadingPreferences || (rankingPreferences
                      ? !priority && (preferenceOrder.length >= maxPriorityItems || !rankingPreference(card))
                      : itemLimitReached && !card.selected)}
                    onClick={() => togglePreferenceCard(card)}
                    style={{ opacity: fadingPreferences && !card.selected ? 0 : 1, transition: "opacity 180ms ease-out" }}>
                    {priority > 0 && <strong style={{ marginRight: "6px" }}>{priority}순위</strong>}
                    {card.label}
                    {card.detail && <small style={{ display: "block" }}>{card.detail}</small>}
                    {rankingPreferences && walkingLabel && <small style={{ display: "block" }}>{walkingLabel}</small>}
                    {!rankingPreference(card) && <small style={{ display: "block" }}>
                      {cityReferencePreferences.has(card.id) ? "참고 정보" : "현재 점수 미반영"}
                    </small>}
                  </button>;
                })}
              </div>
              {preferenceTranscript}
              {(choosingGroups || choosingDetails) && <>
                {choosingDetails && <p id="maru-preference-input-help">
                  목록에 없는 항목을 직접 추가하거나, 고른 항목에서 더 원하는 조건이 있다면 적어주세요.
                </p>}
                {noteTargets.length > 0 && <div className="maru-choices" role="group" aria-label="세부 조건을 입력할 항목">
                  <button type="button" aria-pressed={!noteTarget} onClick={() => { setPreferenceNoteTarget(""); setInput(""); }}>새 항목 추가</button>
                  {noteTargets.map(card => <button type="button" key={card.id} aria-pressed={noteTarget === card.id}
                    onClick={() => { clearPreferenceSuggestion(); setPreferenceMessage(""); setPreferenceNoteTarget(card.id); setInput(preferenceNotes[card.id] ?? ""); }}>
                    {card.label} 조건 더 적기</button>)}
                  {noteTarget && preferenceNotes[noteTarget] && <button type="button" onClick={() => {
                    setPreferenceNotes(previous => ({ ...previous, [noteTarget]: "" }));
                    setPreferenceNoteTarget("");
                    setInput("");
                  }}>추가 조건 지우기</button>}
                </div>}
                {customDraft && !preferenceSuggestion && <div className="maru-choices">
                  <button type="button" onClick={savePreferenceInput} disabled={customDraftExceedsLimit}>카드 추가</button>
                  <button type="button" onClick={suggestPreferences}>문장을 카드로 연결</button>
                </div>}
                {preferenceSuggestion?.loading && <p role="status">마루가 문장에서 생활환경 조건을 찾고 있어요.</p>}
                {preferenceSuggestion?.cards && <fieldset className="maru-question"
                  style={{ margin: "12px 0", padding: "12px", border: "1px solid #cdd7e7", borderRadius: "12px", background: "#fff" }}>
                  <legend>마루가 찾은 생활환경 조건</legend>
                  {preferenceSuggestion.cards.map(card => {
                    const label = criterionLabel(card.id);
                    const update = changes => setPreferenceSuggestion(previous => ({
                      ...previous, cards: previous.cards.map(item => item.id === card.id ? { ...item, ...changes } : item),
                    }));
                    return <div className="maru-actions" key={card.id}>
                      <label><input type="checkbox" checked={card.include}
                        onChange={event => { update({ include: event.target.checked }); if (minutesTarget === card.id) setMinutesTarget(null); }} />
                        {label}{card.action === "REMOVE" ? " 해제" : card.running ? " · 러닝" : ""}</label>
                      {card.action === "SELECT" && <button type="button" aria-pressed={minutesTarget === card.id}
                        disabled={!card.include} onClick={() => { setMinutesTarget(card.id); setInput(""); }}>
                        {label} 도보시간 · {card.minutes ? card.minutes + "분" : "기본값"} 수정</button>}
                      {card.action === "SELECT" && card.firstPriority && <small>1순위 제안</small>}
                    </div>;
                  })}
                  {preferenceSuggestion.memo && <p>참고 메모 · {preferenceSuggestion.memo}</p>}
                  <div className="maru-actions">
                    <button type="button" className="maru-primary" onClick={applySuggestedPreferences}
                      disabled={!preferenceSuggestion.memo && !preferenceSuggestion.cards.some(card => card.include)}>카드에 적용</button>
                    <button type="button" onClick={clearPreferenceSuggestion}>제안 취소</button>
                  </div>
                </fieldset>}
                {preferenceSuggestionError && <p role="status">{preferenceSuggestionError}</p>}
              </>}
              <div className="maru-actions maru-choices">
                {rankingPreferences ? <>
                  <button type="button" onClick={() => setPreferencePhase("groups")}>다시 고르기</button>
                  <button type="button" className="maru-primary" disabled={itemsOverLimit}
                    onClick={finishPreferenceRanking}>우선순위 저장</button>
                </> : choosingGroups ? <>
                  <button type="button" onClick={() => savePreferences([])}>건너뛰기</button>
                  <button type="button" className="maru-primary" disabled={customDraftExceedsLimit || Boolean(preferenceSuggestion)}
                    onClick={beginPreferenceDetails}>세부 조건 고르기</button>
                </> : <>
                  <button type="button" disabled={fadingPreferences} onClick={() => {
                    if (!savePreferenceInput()) return;
                    if (preferenceGroupIndex > 0) setPreferenceGroupIndex(preferenceGroupIndex - 1);
                    else setPreferencePhase("groups");
                  }}>이전</button>
                  <button type="button" disabled={fadingPreferences || customDraftExceedsLimit || Boolean(preferenceSuggestion) || (lastPreferenceGroup && itemsOverLimit)}
                    className="maru-primary" onClick={() => {
                    if (lastPreferenceGroup) beginPreferenceRanking();
                    else if (savePreferenceInput()) setPreferenceGroupIndex(preferenceGroupIndex + 1);
                  }}>{lastPreferenceGroup ? "우선순위 정하기" : "다음 질문"}</button>
                </>}
              </div>
            </section>
          )}
          {showLiveReply && (<>
            <div className="maru-chat-user maru-chat-prompt" role="group" aria-label="나"><p>{commuteReply.prompt}</p></div>
            <div ref={liveReplyRef} className="maru-question maru-chat-bubble maru-live-reply" role="group" aria-label="마루">
              <p role="status">{commuteReply.text || (followupCard && commuteReply.status === "login-required"
                ? "로그인하면 자유롭게 쓴 문장을 해석할 수 있어요. 도보 10분 이내처럼 시간을 입력해도 돼요."
                : commuteReplyMessages[commuteReply.status])}</p>
              {commuteReply.status === "loading" && !commuteReply.text &&
                <div className="maru-typing" aria-hidden="true"><i /><i /><i /></div>}
              {followupCard && commuteReply.status === "done" && commuteReply.suggestion && (
                <button type="button" className="maru-primary" onClick={() =>
                  savePreferenceFollowup(commuteReply.prompt, commuteReply.suggestion)}>이 조건으로 계속</button>
              )}
              <button type="button" onClick={dismissCommuteReply}>
                {commuteReply.status === "loading" ? "답변 취소" : "다시 입력"}
              </button>
            </div>
          </>)}
          {reviewIndex !== null && !followupCard && <div className="maru-actions maru-choices"><button type="button" onClick={nextReviewedStep}>{reviewIndex === step.environment ? "기존 결과로 돌아가기" : "기존 답변으로 다음"}</button></div>}
          {commuteNotice?.tone === "warning" && activeTopic !== "commute" && <p className="maru-reason maru-chat-notice" role="status">
            {commuteNotice.text}
            {commuteNotice.action && <button type="button" onClick={commuteNotice.action.onClick}>{commuteNotice.action.label}</button>}
          </p>}
          {error && <p className="maru-reason" role="status">{error}</p>}
        </>}
        </div>
        </div></div>
          <div className="maru-composer">
            <form className="maru-input maru-composer-fields" onSubmit={submitInput}>
              <input value={input} onChange={event => setInput(event.target.value)} maxLength={140} disabled={composerDisabled}
                aria-label={centumOnly && questionIndex === step.city ? "근무지 주소 또는 건물명" : followupCard ? "생활환경 후속 답변" : "마루에게 답하기"}
                placeholder={composerPlaceholder} />
              <button type="submit" className="maru-primary maru-send-button" aria-label={reviewIndex === null || followupCard ? "답변 보내기" : "답변 수정하기"}
                disabled={composerDisabled || !input.trim()}>
                <svg viewBox="0 0 24 24" fill="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="m21 3-7.5 18-3.7-7.8L2 9.5 21 3Z" stroke="currentColor" />
                  <path d="m9.8 13.2 6-5.4" fill="none" stroke="var(--color-cta-background)" />
                </svg>
              </button>
            </form>
          </div>
        <div className="maru-chat-controls" role="group" aria-label="맞춤 분석 조작">
          <button type="button" className="maru-restart" onClick={() => {
            if (window.confirm("지금까지 입력한 답변을 모두 지우고 처음부터 다시 시작할까요?")) restart();
          }}>처음부터 다시</button>
          {previousIndex >= 0 && !followupCard && <button type="button" onClick={() => edit(previousIndex)}>이전 단계</button>}
          {!onSaveNeighborhood && <button type="button" onClick={onBack}>매물 추천</button>}
        </div>
      </aside>
      <aside className="maru-stage" aria-label="지도와 저장한 기본정보">
        <header className="maru-stage-heading">
          <h2>{done ? "동네 탐색 지도" : "나의 이사 조건"}</h2>
          <div className="maru-actions">
            {done && selectedRow?.totalScore != null && <strong>{selectedRow.totalScore}점</strong>}
            {showNightWalkPanel && <button type="button" className="maru-night-walk-toggle"
              aria-expanded={nightWalkOpen} aria-controls={nightWalkOpen ? "maru-night-walk-panel" : undefined}
              onClick={() => setNightWalkOpen(open => !open)}>
              밤길 확인 <span aria-hidden="true">{nightWalkOpen ? "−" : "+"}</span>
            </button>}
          </div>
        </header>
        {showMap ? <MaruMap answers={mapAnswers} rows={mapRows} preview={previewMap} selected={selectedRow?.name ?? selected ?? mapLeader?.name}
          focusNeighborhood={Boolean((selectedRow || selected) && focus)} onAnswer={submit} onSelect={select}
          facilityPreferences={[...new Set(environmentPreferenceOrder.map(measuredPreference).filter(Boolean))]}
          facilityProgress={result.facilityProgress ?? emptyCandidates}
          nightWalkChecks={nightWalkChecks}
          showConditions={showConditions} centumOnly={centumOnly}
          analyzing={centumOnly && done && result.status === "loading"}
          showCandidateCount={!centumOnly || result.status === "ready"} notice={commuteNotice} />
          : <p className="maru-map-placeholder">근무지를 고르면 주변 동네를 지도에 표시할게요.</p>}
        {!done && <section className="maru-saved-conditions" aria-labelledby="maru-saved-conditions-title">
          <h3 id="maru-saved-conditions-title">이번 대화에서 정한 조건</h3>
          {answeredSteps.length ? <dl>{answeredSteps.map(index => (
            <div key={index}><dt>{chatStepLabel(index, centumOnly)}</dt><dd>{conditionSummary(index)}</dd></div>
          ))}</dl> : <p>마루의 질문에 답하면 여기에 정리돼요.</p>}
          <details className="maru-saved-basics">
            <summary>저장한 기본정보 보기</summary>
            {savedConditionRows.length ? <dl>{savedConditionRows.map(([label, value]) => (
              <div key={label}><dt>{label}</dt><dd>{value}</dd></div>
            ))}</dl> : <p>저장된 기본정보가 없어요.</p>}
          </details>
        </section>}
        {showNightWalkPanel && nightWalkOpen
          ? <NightWalkPanel row={selectedRow} safemapUrl={safemapUrl} />
          : done && selectedRow && <Detail key={selectedRow.name} row={selectedRow} rows={rows} answers={answers}
          onSelect={select} focus={focus} onZoom={() => onFlowChange({
            selected: selectedRow.name, focus: !focus,
          }, true)} onFindListings={findListings} onSave={saveSelected}
          showQuietReference={showQuietReference} nightWalkChecks={nightWalkChecks} referencePreferences={new Set(environmentPreferenceOrder.map(card => card.id))} />}
      </aside>
    </div>}
  </section>;
}

