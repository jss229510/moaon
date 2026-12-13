/*
 * 마루가 통근·주택·생활환경 질문을 진행하고 후보 동네를 지도와 목록에 표시하는 화면입니다.
 * 일반 분석은 센텀시티역 기준으로 통근 후보와 최종 순위를 조회하고, 서버가 반환한 판단 근거를 표시합니다.
 */
import React, { useEffect, useMemo, useRef, useState } from "react";
import { FiSearch } from "react-icons/fi";
import maruImage from "../assets/maru-guide-v2.png";
import {
  addAnswer, answerLabel, areaText, cities, envNames, getQuestion,
  getRecommendations, isSkipped, marketSample, money, names,
  noPreference, priceText, pyeong, step, totalSteps,
} from "../data/maruRecommendation";
import { formatRegionShort, loadMoveConditions } from "../utils/conditionsStore";
import { recordRecentRegion } from "../utils/recentRegionsStore";
import { getServerSession } from "../utils/apiClient";
import { loadKakaoMaps } from "../utils/loadKakaoMaps";

import "./AiRecommendationPage.css";

function MaruReply({ children }) {
  return <div className="maru-reply"><img src={maruImage} alt="" /><div className="maru-reply-content"><strong>마루</strong>{children}</div></div>;
}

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
  for (const { card, position: markerPosition } of markers) {
    const { x, y } = projection.containerPointFromCoords(markerPosition);
    if (x < 0 || x > size.x || y < 0 || y > size.y) {
      card.style.translate = "";
      continue;
    }
    const width = card.offsetWidth;
    const height = card.offsetHeight;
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
    card.style.translate = (position.x - left) + "px " + (position.y - top) + "px";
  }
}

function MaruSearchOverlay({ map, maps, workplace }) {
  const anchorRef = useRef(null);
  useEffect(() => {
    if (!map || !maps || !workplace) return;
    const position = new maps.LatLng(...workplace);
    const updatePosition = () => {
      const point = map.getProjection().containerPointFromCoords(position);
      const anchor = anchorRef.current;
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
      border: "2px dashed var(--maru-green)", borderRadius: "50%", background: "rgb(42 108 78 / 0.10)",
    }}>
      <div ref={sweepRef} style={{ position: "absolute", inset: 0 }}>
        <FiSearch style={{
          position: "absolute", top: 0, left: "50%", translate: "-50% -50%", padding: "0.45rem",
          width: "2rem", height: "2rem", boxSizing: "content-box", borderRadius: "50%",
          background: "var(--maru-green)", color: "white", boxShadow: "0 3px 10px #16352b40",
        }} />
      </div>
    </div>
    <img src={maruImage} alt="" style={{
      position: "absolute", bottom: "1.4rem", left: "0.8rem",
      width: "clamp(3.75rem, 14%, 8rem)", filter: "drop-shadow(0 4px 6px #16352b45)",
    }} />
  </div>;
}

function MaruMap({ answers, rows, selected, focusNeighborhood, onSelect, onAnswer, showConditions,
  centumOnly, showCandidateCount, analyzing, facilityPreferences, facilityProgress }) {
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
  const facilityCriterion = facilityPreferences.length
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
      if (priceCard) current.markers.push({ card: content, position });
    };
    let circle;
    if (!city) {
      for (const option of centumOnly ? [{ name: centumWorkplace.name, work: centumCity.work }] : cities) {
        addPin(option.work, mapLabel(option.name, "maru-marker"), option.name, () => actions.current.onAnswer(option.name));
      }
    } else {
      const workplaceName = centumOnly && city.name === centumCity.name ? centumWorkplace.name : "예시 근무지";
      addPin(city.work, mapLabel(workplaceName, "maru-marker work"), workplaceName);
      if (range?.unit === "km") {
        circle = new maps.Circle({
          map, center: new maps.LatLng(...city.work), radius: range.value * 1000,
          strokeColor: "#216949", strokeWeight: done ? 1 : 2, strokeStyle: "shortdash",
          fillColor: "#216949", fillOpacity: done ? 0.025 : 0.14,
        });
        current.overlays.push(circle);
      }
      for (const row of range ? rows : []) {
        if (focusNeighborhood && row.name !== selected) continue;
        if (!mode) {
          addPin(row.at, mapLabel(row.name, "maru-marker"), row.name);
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
          mapLabel(type && !row.status ? status + " · " + row.building : status, "maru-pin-status"));
        addPin(row.at, pin, row.name, done ? () => actions.current.onSelect(row.name) : null, active);
      }
    }

    const fitView = () => {
      if (!city) {
        map.setBounds(new maps.LatLngBounds(new maps.LatLng(33.08, 125.94), new maps.LatLng(38.62, 131.95)), 24);
        return;
      }

      const workplace = new maps.LatLng(...city.work);
      if (!range || (analyzing && !facilities.size)) {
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
    const viewKey = JSON.stringify([city?.name, range, mode, rows.length, done, analyzing,
      selected, focusNeighborhood, showConditions, facilityCriterion, analyzing ? facilities.size : null]);
    if (previousView.current !== viewKey) {
      previousView.current = viewKey;
      fitView();
    }
    const frame = requestAnimationFrame(current.positionCards);
    return () => cancelAnimationFrame(frame);
  }, [analyzing, answers, centumOnly, city, done, facilities, facilityCriterion, focusNeighborhood, mode, range, ready, rows, selected, showConditions, type]);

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
        const scoreLabel = analyzing ? "점수 계산 중" : match.includedInScore ? "점수 반영" : "점수 미반영";
        detail.textContent = criterionLabel(match.preference) + " · " + match.neighborhood + " 기준점"
          + (match.walkingMinutes == null ? " · " : "에서 ") + walkingLabel + " · " + scoreLabel;
        popupContent.append(detail);
      }
      const label = criterionLabel(facility.preference).split("·")[0].slice(0, 2);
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
      button.textContent = label;
      button.title = facility.name;
      button.setAttribute("aria-label", facility.name + " 시설 정보");
      const overlay = new maps.CustomOverlay({
        map, position, content: button, clickable: true, yAnchor: 0.5, zIndex: 4,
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

  return <div className="maru-map-wrap">
    <div ref={mapElement} className="maru-map" aria-label="동네 탐색 지도" />
    <div className="maru-map-filters">
      {filters.map((filter, index) => <span key={index}>{filter}</span>)}
      {analyzing && facilityCriterion && <div className="maru-facility-filters">
        <small role="status">{facilities.size ? "시설 " + facilities.size + "곳 확인 · 장소 검색: 카카오맵"
          : "선호하신 생활시설의 위치를 확인하고 있어요."}</small>
      </div>}
      {done && !analyzing && rows.length > 0 && facilityCriterion && <div className="maru-facility-filters">
        <div role="group" aria-label="지도에 표시할 생활환경">
          {facilityScope && <button type="button" aria-pressed={facilityCriterion === "all"}
            onClick={() => setFacilityFilter({ scope: facilityScope, key: "all" })}>선택 시설 전체</button>}
          {facilityPreferences.map(key => <button key={key} type="button" aria-pressed={key === facilityCriterion}
            onClick={() => setFacilityFilter({ scope: facilityScope, key })}>{criterionLabel(key)}</button>)}
        </div>
        <small role="status">{facilities.size
          ? [facilityScope && facilityScope + " 주변", "시설 " + facilities.size + "곳", "장소 검색: 카카오맵"].filter(Boolean).join(" · ")
          : (facilityScope ? facilityScope + " 주변에서 " : "") + "확인된 "
            + (facilityCriterion === "all" ? "생활환경" : criterionLabel(facilityCriterion)) + " 시설이 없어요."}</small>
      </div>}
    </div>
    {analyzing && !error && <MaruSearchOverlay map={ready ? resources.current?.map : null}
      maps={resources.current?.maps} workplace={city?.work} />}
    {error && <p className="maru-map-error" role="status">{error}</p>}
  </div>;
}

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
      border: "1px solid #a7c5b1", background: "var(--maru-soft)", color: "var(--maru-ink)",
    }}>
      <strong style={{ display: "block", color: "var(--maru-green)" }}>동네 상세 보기</strong>
      동네를 고르면 시세와 통근 정보를 확인할 수 있어요.
    </p>}
    {!rows.length ? <><p>통근 조건에 맞는 시연 후보가 없어요.</p><button type="button" onClick={onEditRange}>통근 범위 수정</button></> : <>
      <p>{done || excluded.length
        ? "통근 후보 " + rows.length + "곳 중 " + matched.length + "곳 충족"
        : mode + " · 편도 시간순 · " + rows.length + "곳"} · 시연 데이터</p>
      {matched.length > 0 && list(matched)}
      {excluded.length > 0 && <><h3>조건 미충족 {excluded.length}곳</h3>{list(excluded, true)}</>}
    </>}
  </section>;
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

function Detail({ row, rows, answers, onSelect, focus, onZoom, onFindListings }) {
  const marketTab = row.status ? "동네 시세" : "시세·면적";
  const [tab, setTab] = useState(row.status ? "통근·생활" : marketTab);
  const facts = row.status ? null : [["종합 점수", row.score + "점"], [answers[step.mode] + " 편도 예시", row.commute + "분 · 직선 " + row.km.toFixed(1) + "km"],
    ["환경 선호 반영", Math.round(row.environmentScore) + "점"]];

  return <section className="maru-detail" aria-label="동네 상세">
    <div className="maru-detail-head"><div><h2>{row.name}</h2><p>{[answers[step.city].name, row.building, answers[step.lease]].filter(Boolean).join(" · ")}</p></div>
      <div className="maru-actions"><button type="button" onClick={onZoom}>{focus ? "후보 전체 보기" : "이 동네 확대"}</button><button type="button" onClick={() => onSelect(null)}>닫기</button></div>
    </div>
    <div className="maru-actions maru-detail-ranks">{rows.map(candidate => <button type="button" key={candidate.name} aria-pressed={candidate === row}
      onClick={() => onSelect(candidate.name)}>{[rankLabel(candidate), candidate.name].filter(Boolean).join(" ")}</button>)}</div>
    <nav className="maru-tabs" aria-label="동네 분석 메뉴">{["통근·생활", marketTab].map(name => <button type="button" key={name}
      aria-pressed={tab === name} onClick={() => setTab(name)}>{name}</button>)}</nav>
    {row.failures.length > 0 && <p className="maru-reason">{row.failures.join(" · ")}</p>}
    {tab === marketTab && (row.status ? <ServerMarket row={row} answers={answers} /> : <Market row={row} answers={answers} />)}
    {tab === "통근·생활" && (row.status ? <ServerCandidateFacts row={row} /> : <>
      <Facts items={facts} />
      <div className="maru-meters">{row.environment.map((value, index) => <label key={envNames[index]}>{envNames[index]}<meter min={0} max={100} value={value} /><span>{value}</span></label>)}</div>
      <p>환경 60% · 통근 25% · 예산 15% · 시연 데이터</p>
      <a href="https://apply.lh.or.kr/" target="_blank" rel="noreferrer">LH청약플러스에서 공고 보기</a>
    </>)}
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
  STATION_ACCESS: ["역세권", /역세권|지하철역/],
  CONVENIENCE_STORE: ["편의점", /편의점/],
  HOUSEHOLD_GOODS_STORE: ["생활용품점", /생활용품|다이소/],
  GROCERY_STORE: ["마트·슈퍼", /마트|슈퍼/],
  LAUNDROMAT: ["코인세탁소", /세탁소|빨래방/],
  CLINIC: ["병원·의원", /병원|의원/],
  PHARMACY: ["약국", /약국/],
  PARK: ["공원·산책", /공원|산책/],
  RUNNING_ROUTE: ["러닝 코스", /러닝|달리기/],
  GYM: ["헬스장", /헬스|체육관/],
  QUIET_AT_NIGHT: ["밤에 조용한 곳", /조용|소음|한적/],
  NIGHT_WALK: ["밤에 걷기 편한 곳", /야간 보행|밤에 걷|밤길|보안등|CCTV/i],
  AIR_QUALITY: ["대기질", /대기질|미세먼지|공기/],
  LIBRARY: ["도서관", /도서관/],
  CULTURAL_FACILITY: ["문화시설", /문화시설|영화관|공연장/],
};

const unmeasuredPreferences = new Set(["RUNNING_ROUTE", "QUIET_AT_NIGHT", "NIGHT_WALK", "AIR_QUALITY"]);

function measuredPreference(card) {
  if (!card.custom) return unmeasuredPreferences.has(card.id) ? null : card.id;
  const label = card.label.replace(/^(?:가까운|근처의)\s+/, "");
  return Object.entries(preferencesByKey).find(([key, [name, alias]]) =>
    !unmeasuredPreferences.has(key) && (label === name || label.match(alias)?.[0] === label))?.[0] ?? null;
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
    const context = !card.custom && preferenceContextCode(card.id, detailsById.get(card.id)?.contextAnswer);
    if (context) preferenceContexts[card.id] = context;
    if (context || card.id === "QUIET_AT_NIGHT") selectedPreferences.add(card.id);
    if (card.id === "QUIET_AT_NIGHT") continue;
    const key = context ? card.id : measuredPreference(card);
    if (selectedPreferences.has(key)) orderedKeys.push(key);
  }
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
  };
}

function serverPriceLabel(row, type) {
  const amount = type === "월세" ? row.housing?.medianMonthlyRentWon : row.housing?.medianDepositWon;
  if (amount == null) return "시세 미확인";
  const basis = row.housing?.source === "DEMO" ? "예시" : "중앙값";
  return [type, basis, resultMoney.format(amount) + "원"].join(" ");
}

function isDemoCandidate(row) {
  return row.source === "DEMO" || row.housing?.source === "DEMO";
}

// 통근 조건이 같으면 후속 질문 중에는 1차 후보 요청을 유지합니다.
function useNeighborhoodCandidates(enabled, cityName, range, mode, final) {
  const { unit, value } = range ?? {};
  const transportMode = transportModes[mode];
  const commute = useMemo(() => {
    if (!enabled || cityName !== centumCity.name || !transportMode || !Number.isFinite(value) || value <= 0) {
      return null;
    }
    return {
      workplaceName: centumWorkplace.name,
      workplaceLatitude: centumWorkplace.latitude,
      workplaceLongitude: centumWorkplace.longitude,
      mode: transportMode,
      ...(unit === "km" ? { maxStraightLineDistanceMeters: Math.round(value * 1000) }
        : { maxCommuteMinutes: Math.ceil(value) }),
    };
  }, [enabled, cityName, transportMode, unit, value]);
  const [analysisId] = useState(() => globalThis.crypto?.randomUUID?.());
  const request = useMemo(() => {
    if (!commute || final === null) return null;
    return final ? { stage: "FINAL", commute, analysisId, ...final } : { stage: "COMMUTE", commute, analysisId };
  }, [analysisId, commute, final]);
  const [result, setResult] = useState(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!request) return;
    const controller = new AbortController();
    const streaming = request.stage === "FINAL";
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
        conditionChecks: candidate.conditionChecks,
        scoreReasons: candidate.scoreReasons ?? [],
        facilities: Array.isArray(candidate.facilities) ? candidate.facilities : [],
        failures: candidate.conditionChecks
          .filter(check => check.status === "NOT_MATCHED")
          .map(check => check.explanation),
        reviews: candidate.conditionChecks
          .filter(check => check.status === "NEEDS_REVIEW")
          .map(check => check.explanation),
      }));
      if (!controller.signal.aborted) setResult({
        request, status: "ready", rows,
        excludedConfirmed: payload.excludedConfirmedCriteria ?? [],
        excludedReference: payload.excludedReferenceCriteria ?? [],
      });
    }).catch(() => {
      if (!controller.signal.aborted) setResult({ request, status: "error", rows: emptyCandidates });
    });
    return () => controller.abort();
  }, [request, attempt]);

  if (!request) return { status: "idle", rows: emptyCandidates };
  if (result?.request !== request) return { status: "loading", rows: emptyCandidates };
  return {
    ...result,
    retry: () => {
      setResult(null);
      setAttempt(previous => previous + 1);
    },
  };
}

function CommuteCandidateList({ result, onEditRange, onEditWorkplace }) {
  const { status, rows, retry } = result;
  return <section className="maru-results" aria-label="통근 후보 목록">
    {status === "idle" && <>
      <p role="status">현재 센텀시티역 기준으로 통근 후보를 조회할 수 있어요.</p>
      <button type="button" onClick={onEditWorkplace}>근무지 다시 선택</button>
    </>}
    {status === "loading" && <p role="status">통근 후보를 불러오고 있어요.</p>}
    {(status === "error" || status === "busy") && <>
      <p className="maru-reason" role="status">{status === "busy"
        ? "추천 요청이 많아요. 잠시 후 다시 조회해 주세요." : "통근 후보를 불러오지 못했어요."}</p>
      <button type="button" onClick={retry}>다시 조회</button>
    </>}
    {status === "ready" && (rows.length ? <>
      {rows.some(row => row.source === "DEMO") && <p>시연용 통근 데이터예요.</p>}
      <ul className="maru-candidates">{rows.map(row => (
        <li key={row.regionCode}><div className={row.status === "NOT_MATCHED" ? "excluded" : ""}>
          <strong>{row.name}</strong>
          <span>{commuteTimeLabel(row)}</span>
          <span>{commuteStatusLabels[row.status]}</span>
          {[...row.failures, ...row.reviews].map(reason => <span key={reason}>{reason}</span>)}
        </div></li>
      ))}</ul>
      {!rows.some(row => row.status === "MATCHED") &&
        <button type="button" onClick={onEditRange}>통근 범위 수정</button>}
    </> : <>
      <p>통근 후보가 없어요.</p>
      <button type="button" onClick={onEditRange}>통근 범위 수정</button>
    </>)}
  </section>;
}

function ServerMarket({ row, answers }) {
  const type = answers[step.lease];
  return <div className="maru-market">
    <small>{row.housing?.source === "DEMO" ? "시연용 동네 시세" : "동네 시세"}</small>
    <h3>{serverPriceLabel(row, type)}</h3>
    {row.housing?.transactionCount > 0 && <p>
      {row.housing.transactionMonth ? row.housing.transactionMonth + " 계약분 · " : ""}집계 거래 {row.housing.transactionCount}건
    </p>}
    <p>전용면적, 관리비, 예산 충족 여부는 개별 매물에서 확인할 수 있어요.</p>
  </div>;
}

function ScoreReasons({ row }) {
  if (!row.scoreReasons.length) return <p>비교할 수 있는 점수 항목이 없어요.</p>;
  return <ul>{row.scoreReasons.map(({ criterion, score, explanation }) =>
    <li key={criterion}><strong>{criterionLabel(criterion)} {score > 0 ? "충족" : "미충족"}</strong> · {explanation}</li>)}</ul>;
}

const requirementStatusLabels = {
  MATCHED: "충족",
  NEEDS_REVIEW: "미확인",
  NOT_MATCHED: "미충족",
};

function FinalRequirementChecks({ row }) {
  const commuteChecks = row.conditionChecks?.filter(check =>
    check.key === "COMMUTE_TIME" || check.key === "COMMUTE_DISTANCE") ?? [];
  const costCheck = row.conditionChecks?.find(check => check.key === "MONTHLY_COST");
  const checks = [
    ...(commuteChecks.length ? commuteChecks.map(check =>
      [check.key === "COMMUTE_DISTANCE" ? "통근 거리" : "통근시간", check])
      : [["통근시간", null]]),
    ["월 지출", costCheck],
  ];
  return <section className="maru-requirement-checks" aria-label="필수 조건">
    <strong>필수 조건</strong>
    <dl>{checks.map(([label, check]) => <div key={label}>
      <dt>{label} · {requirementStatusLabels[check?.status] ?? "미확인"}</dt>
      <dd>{check?.explanation ?? (label === "월 지출" ? "개별 매물 비용 확인이 필요해요." : commuteTimeLabel(row))}</dd>
    </div>)}</dl>
  </section>;
}

function ServerCandidateFacts({ row }) {
  const score = row.totalScore ?? row.referenceScore;
  const facts = [
    ["후보 상태", requirementStatusLabels[row.status] ?? "미확인"],
  ];
  if (row.distance != null) facts.push(["직선거리", (row.distance / 1000).toFixed(1) + "km"]);
  if (row.transfers != null) facts.push(["환승", row.transfers + "회"]);
  if (score != null) facts.push(["생활환경 " + rankLabel(row), score + "점"]);

  return <>
    <FinalRequirementChecks row={row} />
    <Facts items={facts} />
    {isDemoCandidate(row) && <p>시연용 데이터예요.</p>}
    {row.reviews.length > 0 && <p className="maru-reason">{row.reviews.join(" · ")}</p>}
    <h3>생활환경 점수 근거</h3>
    <ScoreReasons row={row} />
  </>;
}

function ServerRecommendationReason({ rows, environmentOrder }) {
  const hasConfirmed = rows.some(row => row.rank === 1);
  const rankOf = row => hasConfirmed ? row.rank : row.referenceRank;
  const scoreOf = row => hasConfirmed ? row.totalScore : row.referenceScore;
  const ranked = rows.filter(row => rankOf(row) != null);
  const leader = ranked.find(row => rankOf(row) === 1);
  const comparison = ranked.find(row => row !== leader);
  const walkingTieBreak = Boolean(leader && comparison &&
    scoreOf(leader) === scoreOf(comparison) && rankOf(leader) !== rankOf(comparison));
  const reasonByKey = new Map(leader?.scoreReasons.map(reason => [reason.criterion, reason]));
  const comparisonByKey = new Map(comparison?.scoreReasons.map(reason => [reason.criterion, reason]));
  const priority = [...new Set([...environmentOrder.map(measuredPreference), ...reasonByKey.keys()])];
  const comparedKeys = priority.filter(key => reasonByKey.has(key) && comparisonByKey.has(key));
  const advantage = comparedKeys.find(key => reasonByKey.get(key).score > comparisonByKey.get(key).score);
  const tradeoff = comparedKeys.find(key => reasonByKey.get(key).score < comparisonByKey.get(key).score);
  const anchor = priority.find(key => reasonByKey.has(key));
  const comparisonKeys = [...new Set([advantage, tradeoff, ...comparedKeys])].filter(Boolean).slice(0, 2);
  const facts = leader ? JSON.stringify({
    rankType: hasConfirmed ? "통근 조건을 충족한 동네의 생활환경 순위" : "통근 확인이 필요한 동네의 생활환경 참고 점수",
    primary: { name: leader.name, score: scoreOf(leader), rank: rankOf(leader) },
    comparison: comparison ? { name: comparison.name, score: scoreOf(comparison), rank: rankOf(comparison) } : null,
    ...(walkingTieBreak && { walkingTieBreak: true }),
    criteria: (comparison ? comparisonKeys : [anchor].filter(Boolean)).map(key => ({
      name: criterionLabel(key), primary: reasonByKey.get(key).explanation,
      other: comparisonByKey.get(key)?.explanation,
      higher: !comparisonByKey.has(key) || reasonByKey.get(key).score === comparisonByKey.get(key).score
        ? null : reasonByKey.get(key).score > comparisonByKey.get(key).score ? leader.name : comparison.name,
    })),
  }) : "";
  const [aiExplanation, setAiExplanation] = useState(null);
  useEffect(() => {
    if (!facts || facts.length > 480 || !getMaruAccessToken()) return;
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
  }, [facts]);
  const currentExplanation = aiExplanation?.facts === facts ? aiExplanation : null;
  const explanation = currentExplanation?.text.trim() ? currentExplanation.text : "";
  const explanationLabel = explanation
    ? currentExplanation.complete ? "AI 순위 설명" : "AI 순위 설명 작성 중"
    : "기본 순위 안내";
  if (!leader) return null;

  const leaders = ranked.filter(row => rankOf(row) === 1);
  const tied = leaders.length > 1;
  const leaderNames = leaders.map(row => row.name).join("·");
  const notable = advantage ?? anchor;
  const fallback = tied
    ? leaderNames + "의 생활환경 점수와 도보 기준이 같아요."
    : walkingTieBreak
      ? leader.name + "은 " + comparison.name + "과 점수가 같아, 선호 시설까지의 가중 평균 도보 시간과 통근시간 순으로 비교했어요."
      : advantage
        ? leader.name + "은 " + comparison.name + "과 달리 " + criterionLabel(advantage) + " 조건을 충족했어요."
        : notable
          ? criterionLabel(notable) + " · " + reasonByKey.get(notable).explanation
          : "확인된 항목으로 순위를 매겼어요.";
  return <section className="maru-result-summary" aria-label="마루의 분석 요약">
    <header>
      <div><small>마루의 분석 · {hasConfirmed ? "생활환경 순위" : "생활환경 참고 순위"}</small>
        <h2>{leaderNames} {tied ? "공동 1위" : "1위"}</h2></div>
      <strong className="maru-result-score">{scoreOf(leader)}점</strong>
    </header>
    <div className="maru-explanation" aria-live="polite" aria-busy={Boolean(explanation && !currentExplanation.complete)}>
      <small className="maru-reply-source">{explanationLabel}</small>
      <p>{explanation || fallback}</p>
    </div>
    {!hasConfirmed && <small>이 후보는 필수 조건을 더 확인해야 해요.</small>}
    <details><summary>생활환경 점수 근거 보기</summary><ScoreReasons row={leader} /></details>
  </section>;
}

function candidateHighlight(row, candidates, environmentOrder) {
  const keys = [...new Set([...environmentOrder.map(measuredPreference), ...row.scoreReasons.map(reason => reason.criterion)])];
  const reasons = keys.map(key => row.scoreReasons.find(reason => reason.criterion === key))
    .filter(reason => reason?.score > 0);
  for (const reason of reasons) {
    const peerScores = candidates.filter(candidate => candidate !== row)
      .flatMap(candidate => candidate.scoreReasons.filter(peer => peer.criterion === reason.criterion).map(peer => peer.score));
    if (peerScores.length && reason.score >= Math.max(...peerScores)) {
      const label = peerScores.includes(reason.score) ? "공동 최고점" : "후보 중 최고점";
      return { reason, label };
    }
  }
  const strongest = reasons.reduce((best, reason) => !best || reason.score > best.score ? reason : best, null);
  return strongest ? { reason: strongest, label: "주요 점수 항목" } : null;
}

function majorRoadReferenceLabel(metric) {
  const percentage = metric?.percentage;
  return Number.isFinite(percentage) && percentage >= 0 && percentage <= 100
    ? resultMoney.format(percentage) + "%"
    : "미확인";
}

function FinalCandidateList({ result, type, selected, onSelect, onEdit, onFindListings, environmentOrder, showQuietReference }) {
  const { status, rows, retry } = result;
  const groups = [
    ["통근 조건 충족 · 생활환경 순위", "MATCHED", result.excludedConfirmed],
    ["통근시간 확인 필요 · 참고 후보", "NEEDS_REVIEW", result.excludedReference],
    ["통근 조건 밖 동네", "NOT_MATCHED", []],
  ];
  return <section className="maru-results" aria-label="동네 추천 결과"
    style={{ maxHeight: "none", overflow: "visible", padding: "10px 0 0" }}>
    <h2>동네 추천 결과</h2>
    {status === "idle" && <>
      <p role="status">현재 추천 기준에 맞게 이전 답변을 다시 선택해 주세요.</p>
      <button type="button" onClick={onEdit}>추천 조건 수정</button>
    </>}
    {status === "loading" && <p role="status">마루가 근무지 주변에서 주택 조건과 생활환경을 비교하고 있어요.</p>}
    {(status === "error" || status === "busy") && <>
      <p className="maru-reason" role="status">{status === "busy"
        ? "추천 요청이 많아요. 잠시 후 다시 조회해 주세요." : "최종 추천을 불러오지 못했어요."}</p>
      <button type="button" onClick={retry}>다시 조회</button>
    </>}
    {status === "ready" && (rows.length ? <>
      <p>통근 조건으로 동네를 먼저 추리고, 생활환경 선호 점수로 순위를 정했어요. 시세와 주택 조건은 참고로 보여드려요.</p>
      {!rows.some(row => row.status === "MATCHED") && <p className="maru-reason" role="status">
        {rows.some(row => row.status === "NEEDS_REVIEW")
          ? "통근시간을 확인한 동네가 아직 없어요. 아래 참고 후보는 잠시 후 다시 조회하면 순위에 포함될 수 있어요."
          : "통근 조건을 충족한 동네가 없어요. 편도시간 상한이나 교통수단을 바꿔 보세요."}
      </p>}
      {rows.some(isDemoCandidate) && <p>시연용 데이터가 포함되어 있어요.</p>}
      {groups.map(([label, groupStatus, excluded]) => {
        const candidates = rows.filter(row => row.status === groupStatus);
        if (!candidates.length) return null;
        const unavailableCriteria = excluded.filter(key => key !== "QUIET_AT_NIGHT");
        return <div key={groupStatus}>
          <h3>{label} {candidates.length}곳</h3>
          {groupStatus !== "NOT_MATCHED" && !candidates.some(row => (row.totalScore ?? row.referenceScore) != null) &&
            <p>공통으로 비교할 수 있는 생활환경 지표가 없어 순위를 보류했어요.</p>}
          {unavailableCriteria.length > 0 && <p>공통 자료가 없는 생활환경 항목 · {unavailableCriteria.map(criterionLabel).join(", ")}</p>}
          <ul className="maru-candidates" style={{ gridTemplateColumns: "minmax(0, 1fr)" }}>
            {candidates.map(row => {
              const score = row.totalScore ?? row.referenceScore;
              const highlight = candidateHighlight(row, candidates, environmentOrder);
              return <li key={row.regionCode} className="maru-result-row">
                <div>
                  <header className="maru-candidate-heading">
                    <button type="button" className="maru-candidate-title"
                      aria-label={row.name + " 동네 분석 열기"} aria-pressed={selected === row.name}
                      onClick={() => onSelect(row.name)}>{[rankLabel(row), row.name].filter(Boolean).join(" ")}</button>
                  </header>
                  <FinalRequirementChecks row={row} />
                  <span>동네 시세 참고 · {serverPriceLabel(row, type)}</span>
                  {score != null
                    ? <span className="maru-candidate-score">{row.totalScore != null ? "생활환경" : "생활환경 참고"} {score}점</span>
                    : row.status !== "NOT_MATCHED" && <span className="maru-candidate-score pending">생활환경 점수 산정 보류</span>}
                  {highlight && <div className="maru-candidate-highlight">
                    <strong>{criterionLabel(highlight.reason.criterion)} {highlight.reason.score}점 · {highlight.label}</strong>
                    <span>{highlight.reason.explanation}</span>
                  </div>}
                  {showQuietReference && <div className="maru-road-reference">
                    <small>밤에 조용한 곳 참고 · 점수 미반영</small>
                    <span>주요 도로 100m 이내 주거 건물 비율 <strong>{majorRoadReferenceLabel(row.majorRoadProximity)}</strong></span>
                  </div>}
                  {row.failures[0] && <span>{row.failures[0]}</span>}
                </div>
                <div className="maru-actions">
                  <button type="button" aria-label={row.name + " 분석결과 상세"}
                    aria-pressed={selected === row.name} onClick={() => onSelect(row.name)}>분석결과 상세</button>
                  {onFindListings && row.status !== "NOT_MATCHED" &&
                    <button type="button" className="maru-primary" aria-label={row.name + " 매물 찾기"}
                      onClick={() => onFindListings(row)}>매물 찾기</button>}
                </div>
              </li>;
            })}
          </ul>
        </div>;
      })}
    </> : <><p>조회된 동네가 없어요.</p><button type="button" onClick={onEdit}>추천 조건 수정</button></>)}
  </section>;
}

const greetingMessages = {
  "login-required": "반가워요! 먼저 새 직장이 어디에 있는지 알려주세요.",
  "rate-limited": "요청이 많아요. 아래 질문에서 시작할 수 있어요.",
  error: "인사를 불러오지 못했어요. 아래 질문에서 시작할 수 있어요.",
  done: "",
};

function getMaruAccessToken() {
  return getServerSession()?.token ?? null;
}

async function readMaruReply(message, signal, appendText, receiveSuggestion, purpose = "commute", housingContext) {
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
      ...(purpose === "housing" && { housingContext }),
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
    else if (type === "housing" && payload && typeof payload === "object") receiveSuggestion?.(payload);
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
  .maru-facility-filters button[aria-pressed="true"] { background: #135d4e; color: #fff; }
  .maru-facility-filters small {
    padding: 3px 7px; border-radius: 5px; background: var(--maru-paper); font-size: 11px;
  }
  .maru-map .maru-map-anchor { display: block; width: max-content; padding: 0; border: 0; background: transparent; }
  .maru-map-anchor .maru-pin, .maru-map-anchor .maru-marker { transform: none; position: relative; }
  .maru-map .maru-facility-pin {
    box-sizing: border-box; display: grid; place-items: center; border: 2px solid white;
    width: 30px; min-height: 22px; padding: 0; border-radius: 10px; background: #135d4e;
    box-shadow: 0 1px 5px #0007; color: white; font-size: 9px; font-weight: 750;
  }
  .maru-map .maru-facility-pin:hover:not(:disabled) { background: #135d4e; color: white; }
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
  .maru-chat .maru-layout { min-height: 0; height: calc(100dvh - 76px); }
  .maru-chat-header > .maru-actions { grid-column: 1 / -1; justify-content: flex-end; margin: 0; }
  .maru-chat .maru-conversation {
    --maru-chat-inset: clamp(14px, 2vw, 28px);
    --maru-chat-width: 1080px;
    --maru-character-width: clamp(58px, 16vw, 190px);
    --maru-chat-gap: clamp(10px, 2vw, 26px);
    display: flex; flex-direction: column; overflow: hidden; padding: 0; background: var(--maru-soft);
  }
  .maru-chat-header { display: grid; grid-template-columns: minmax(105px, 1fr) minmax(0, 1.65fr); align-items: center; gap: 14px; padding: clamp(10px, 1.5vw, 20px); background: var(--maru-paper); border-bottom: 1px solid var(--maru-line); }
  .maru-chat .maru-profile { margin: 0; min-width: 0; padding: 5px 7px; flex-wrap: nowrap; }
  .maru-chat .maru-profile { padding: 10px 12px; }
  .maru-chat .maru-steps { display: flex; flex-wrap: wrap; align-content: center; gap: 6px; }
  .maru-chat .maru-steps button { min-height: 32px; padding: 6px 10px; font-size: clamp(11px, 1vw, 13px); line-height: 1.2; }
  .maru-chat-thread { overflow: auto; flex: 1; min-height: 0; padding: var(--maru-chat-inset); scrollbar-gutter: stable; }
  .maru-chat-body {
    display: grid; grid-template-columns: var(--maru-character-width) minmax(0, 1fr);
    gap: var(--maru-chat-gap); max-width: var(--maru-chat-width); margin-inline: auto;
  }
  .maru-chat-content { min-width: 0; }
  .maru-chat-sidebar { position: sticky; top: 0; align-self: start; min-width: 0; }
  .maru-chat-character { margin: 0; padding-top: 8px; }
  .maru-saved-conditions {
    margin-top: 8px; padding: 10px; border: 1px solid var(--maru-line);
    border-radius: 10px; background: var(--maru-paper); color: var(--maru-ink);
  }
  .maru-saved-conditions h3 { margin: 0; font-size: 13px; }
  .maru-saved-conditions dl { display: grid; gap: 6px; margin: 8px 0 0; }
  .maru-saved-conditions dl div { display: grid; gap: 2px; }
  .maru-saved-conditions dt { color: var(--maru-muted); font-size: 11px; }
  .maru-saved-conditions dd { margin: 0; font-size: 12px; font-weight: 600; overflow-wrap: anywhere; }
  .maru-saved-conditions p { margin: 6px 0 0; color: var(--maru-muted); font-size: 12px; }
  .maru-commute-preview {
    position: relative; margin-top: 8px; border: 1px solid var(--maru-line);
    border-radius: 10px; background: var(--maru-paper);
  }
  .maru-commute-preview summary {
    padding: 7px; cursor: pointer; color: var(--maru-ink); font-size: 12px; font-weight: 700;
  }
  .maru-commute-count { margin-inline-start: 4px; color: var(--maru-muted); font-weight: 500; }
  .maru-commute-preview .maru-results { padding: 8px; }
  .maru-commute-preview .maru-candidates { grid-template-columns: minmax(0, 1fr); }
  .maru-commute-preview .maru-results button { white-space: normal; }
  .maru-chat-character img { display: block; width: 100%; height: auto; object-fit: contain; filter: drop-shadow(0 7px 12px rgb(var(--color-primary-rgb) / .14)); transform-origin: center bottom; }
  .maru-chat-transcript { display: grid; gap: 16px; margin: 0 0 18px; padding: 0; list-style: none; }
  .maru-chat-exchange { display: grid; gap: 8px; }
  .maru-chat-user { justify-self: end; width: fit-content; max-width: 85%; margin-left: auto; padding: 10px 14px; border-radius: 16px 16px 5px 16px; background: var(--maru-green); color: #fff; overflow-wrap: anywhere; }
  .maru-chat-user small { display: block; color: inherit; opacity: .85; margin-bottom: 3px; }
  .maru-chat .maru-chat-bubble { width: fit-content; max-width: min(94%, 650px); margin-right: auto; padding: 12px 15px; border-radius: 5px 16px 16px 16px; background: var(--maru-paper); }
  .maru-chat-bubble small { color: var(--maru-green); font-weight: 700; }
  .maru-chat .maru-chat-bubble.maru-chat-question, .maru-chat .maru-live-reply { position: relative; overflow: visible; }
  .maru-chat-question::before, .maru-live-reply::before {
    content: ""; position: absolute; left: -6px; top: 15px; width: 10px; height: 10px;
    transform: rotate(45deg); background: inherit; border-left: 1px solid var(--maru-line); border-bottom: 1px solid var(--maru-line);
  }
  .maru-chat .maru-chat-thread p { font-size: clamp(14px, 1.15vw, 16px); line-height: 1.5; }
  .maru-chat .maru-chat-user p { color: inherit; }
  .maru-chat .maru-input { flex-wrap: nowrap; }
  .maru-chat .maru-input input { min-height: 42px; padding: 9px 12px; font-size: 15px; }
  .maru-chat-current { display: grid; gap: 10px; }
  .maru-chat .maru-composer {
    flex: none; overflow: hidden; scrollbar-gutter: stable; padding: 12px var(--maru-chat-inset);
    border-top: 1px solid var(--maru-line); background: var(--maru-paper);
  }
  .maru-chat .maru-composer-fields {
    box-sizing: border-box; max-width: var(--maru-chat-width); margin-inline: auto;
    padding-inline-start: calc(var(--maru-character-width) + var(--maru-chat-gap)); gap: 8px;
  }
  .maru-chat .maru-composer input { min-height: 46px; }
  .maru-chat .maru-journey-chat { height: calc(100dvh - 76px); min-height: 0; background: #f5f7fa; }
  .maru-journey-chat .maru-conversation { background: transparent; }
  .maru-journey-chat .maru-chat-header { display: grid; grid-template-columns: 1fr auto; gap: 18px; padding: 28px clamp(20px, 6vw, 90px) 20px; border: 0; background: transparent; }
  .maru-journey-heading { display: flex; align-items: end; justify-content: space-between; gap: 16px; grid-column: 1 / -1; }
  .maru-journey-heading small { color: var(--maru-green); font-size: 13px; font-weight: 700; }
  .maru-journey-heading h1 { margin-top: 8px; color: var(--maru-ink); font-size: clamp(23px, 2.2vw, 32px); }
  .maru-journey-heading > strong { flex: none; font-size: 17px; }
  .maru-journey-heading > strong span { color: var(--maru-muted); font-size: 12px; font-weight: 400; }
  .maru-journey-chat .maru-profile { display: none; }
  .maru-journey-chat .maru-chat-header > .maru-actions { grid-column: 2; grid-row: 2; }
  .maru-journey-chat .maru-chat-header > .maru-actions button { padding: 9px 13px; border-radius: 10px; background: var(--maru-paper); }
  .maru-journey-progress { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; grid-column: 1 / -1; grid-row: 3; }
  .maru-journey-group { display: flex; align-items: start; gap: 10px; min-width: 0; padding: 15px; border: 1px solid var(--maru-line); border-radius: 15px; background: var(--maru-paper); }
  .maru-journey-group.is-current { border-color: var(--maru-green); }
  .maru-journey-number { display: grid; place-items: center; flex: none; width: 25px; height: 25px; border-radius: 50%; background: var(--maru-soft); color: var(--maru-muted); font-weight: 700; }
  .maru-journey-group.is-current .maru-journey-number { background: var(--maru-green); color: white; }
  .maru-journey-group > div { flex: 1; min-width: 0; }
  .maru-journey-group strong { display: block; font-size: 14px; }
  .maru-journey-group small { display: block; margin: 8px 0 14px; color: var(--maru-muted); font-size: 11px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .maru-journey-group i { display: block; height: 3px; border-radius: 3px; background: var(--maru-green); }
  .maru-journey-group > span:last-child { flex: none; color: var(--maru-muted); font-size: 12px; }
  .maru-journey-chat .maru-steps { grid-column: 1; grid-row: 2; align-items: center; }
  .maru-journey-chat .maru-steps button { min-height: 28px; padding: 4px 8px; border-radius: 999px; background: transparent; }
  .maru-journey-edit { grid-column: 1; grid-row: 2; align-self: center; color: var(--maru-green); font-size: 12px; }
  .maru-journey-edit summary { width: fit-content; cursor: pointer; }
  .maru-journey-edit .maru-steps { display: flex; margin-top: 8px; }
  .maru-journey-chat .maru-chat-thread { padding: 0 clamp(20px, 6vw, 90px) 20px; }
  .maru-journey-chat .maru-chat-body { grid-template-columns: minmax(0, 1fr) minmax(240px, 300px); gap: 20px; max-width: none; min-height: 100%; }
  .maru-journey-chat .maru-chat-content { order: 1; min-width: 0; padding: 22px; border: 1px solid var(--maru-line); border-radius: 17px; background: var(--maru-paper); }
  .maru-journey-chat .maru-chat-sidebar { order: 2; padding: 20px; border: 1px solid var(--maru-line); border-radius: 17px; background: var(--maru-paper); }
  .maru-journey-chat .maru-saved-conditions { margin: 0; padding: 0; border: 0; }
  .maru-journey-chat .maru-saved-conditions h3 { font-size: 17px; }
  .maru-journey-chat .maru-saved-conditions > p { margin: 7px 0 0; color: var(--maru-muted); font-size: 12px; }
  .maru-journey-chat .maru-condition-section { margin-top: 18px; padding-top: 15px; border-top: 1px solid var(--maru-line); }
  .maru-journey-chat .maru-condition-section h4 { margin: 0 0 5px; color: var(--maru-green); font-size: 13px; }
  .maru-journey-chat .maru-saved-conditions dl { gap: 0; }
  .maru-journey-chat .maru-saved-conditions dl div { display: flex; justify-content: space-between; gap: 10px; padding: 12px 0; border-bottom: 1px solid var(--maru-line); }
  .maru-journey-chat .maru-saved-conditions dd { text-align: right; }
  .maru-chat-partner { display: flex; align-items: center; gap: 12px; padding-bottom: 16px; margin-bottom: 18px; border-bottom: 1px solid var(--maru-line); }
  .maru-chat-partner img { width: 48px; height: 48px; object-fit: contain; border-radius: 12px; background: var(--maru-soft); }
  .maru-chat-partner strong { font-size: 15px; }
  .maru-chat-partner strong span { color: var(--maru-muted); font-weight: 400; }
  .maru-chat-partner p { margin-top: 3px; font-size: 12px; }
  .maru-chat-partner small { margin-left: auto; color: var(--maru-green); white-space: nowrap; }
  .maru-journey-chat .maru-chat-bubble { border: 1px solid var(--maru-line); background: var(--maru-soft); }
  .maru-journey-chat .maru-chat-user { background: var(--color-primary-tint); color: var(--maru-green); }
  .maru-journey-chat .maru-chat-greeting { margin-bottom: 18px; }
  .maru-journey-chat .maru-chat-transcript { gap: 18px; margin-bottom: 18px; }
  .maru-journey-chat .maru-chat-exchange { gap: 10px; }
  .maru-journey-chat .maru-chat-current { gap: 12px; }
  .maru-journey-chat .maru-reply { display: grid; grid-template-columns: 28px minmax(0, 1fr); gap: 9px; align-items: start; }
  .maru-journey-chat .maru-reply > img { width: 28px; height: 28px; border-radius: 50%; object-fit: contain; background: var(--maru-soft); }
  .maru-journey-chat .maru-reply-content { min-width: 0; }
  .maru-journey-chat .maru-reply-content > strong { display: block; margin: 0 0 5px; color: var(--maru-muted); font-size: 12px; }
  .maru-journey-chat .maru-reply .maru-chat-bubble { max-width: min(100%, 650px); }
  .maru-journey-chat .maru-reply .maru-choices { margin-top: 12px; }
  .maru-journey-chat .maru-chat-question::before, .maru-journey-chat .maru-live-reply::before { display: none; }
  .maru-journey-chat .maru-composer { margin: 0 clamp(20px, 6vw, 90px) 20px; padding: 0; border: 0; border-radius: 12px; background: transparent; }
  .maru-journey-chat .maru-composer-fields { max-width: none; margin-right: 320px; padding: 0; border: 1px solid var(--maru-line); border-radius: 12px; background: var(--maru-paper); }
  .maru-journey-chat .maru-composer-fields input { border: 0; background: transparent; }
  .maru-flow .maru-send-button { display: grid; place-items: center; width: 42px; height: 42px; align-self: center; margin-right: 5px; padding: 9px; border-radius: 10px; }
  .maru-send-button svg { width: 23px; height: 23px; }
  @media (max-width: 900px) {
    .maru-journey-progress { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .maru-journey-chat .maru-chat-body { grid-template-columns: minmax(0, 1fr); }
    .maru-journey-chat .maru-chat-sidebar { order: 0; position: static; }
    .maru-journey-chat .maru-composer-fields { margin-right: 0; }
  }
  @media (max-width: 600px) {
    .maru-journey-progress { grid-template-columns: minmax(0, 1fr); }
    .maru-journey-chat .maru-chat-header > .maru-actions, .maru-journey-edit { grid-column: 1 / -1; grid-row: auto; }
    .maru-journey-progress { grid-row: auto; }
    .maru-journey-heading { align-items: start; flex-direction: column; }
    .maru-chat-partner small { display: none; }
  }
  @media (max-width: 760px) {
    .maru-chat .maru-layout, .maru-chat .maru-journey-chat { height: calc(100dvh - 56px); }
  }
  .maru-chat .maru-results-layout .maru-chat-body { display: block; max-width: none; }
  .maru-results-layout .maru-profile img { width: 40px; height: 40px; object-fit: contain; }
  .maru-result-summary { display: grid; gap: 8px; padding: 15px; border: 1px solid var(--maru-line); border-radius: 14px; background: var(--maru-paper); }
  .maru-result-summary header { display: flex; align-items: start; justify-content: space-between; gap: 8px; }
  .maru-result-summary h2 { font-size: clamp(18px, 1.7vw, 24px); margin: 3px 0 0; }
  .maru-result-summary p { margin: 0; }
  .maru-reply-source {
    display: inline-block; margin-bottom: 4px; padding: 2px 7px; border-radius: 999px;
    background: var(--maru-soft); font-size: 11px; font-weight: 700;
  }
  .maru-result-summary small { color: var(--maru-muted); }
  .maru-result-summary details { border-top: 1px solid var(--maru-line); padding-top: 7px; }
  .maru-result-summary summary { cursor: pointer; color: var(--maru-green); font-size: 14px; }
  .maru-result-score { flex: none; padding: 5px 9px; border-radius: 8px; background: var(--maru-soft); color: var(--maru-green); }
  .maru-results-layout .maru-candidates .maru-result-row { display: grid; gap: 9px; padding: 11px; border: 1px solid var(--maru-line); border-radius: 12px; background: var(--maru-paper); }
  .maru-results-layout .maru-result-row > div { border: 0; padding: 0; height: auto; background: transparent; }
  .maru-result-row > div:first-child { gap: 5px; }
  .maru-candidate-heading { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 4px 10px; }
  .maru-results .maru-candidate-title {
    min-height: 30px; padding: 0; border: 0; background: transparent;
    color: var(--maru-green); font-size: inherit; font-weight: 750; text-align: start;
  }
  .maru-results .maru-candidate-title:hover { text-decoration: underline; }
  .maru-candidate-score { justify-self: start; padding: 4px 9px; border-radius: 999px; font-weight: 750; background: var(--color-info-soft, #edf3ff); color: var(--maru-green); }
  .maru-candidate-score.pending { background: #fff3d2; color: #784813; }
  .maru-candidate-highlight { display: grid; gap: 2px; margin-top: 4px; padding: 7px 9px; border-radius: 8px; background: var(--color-info-soft, #edf3ff); }
  .maru-candidate-highlight strong { font-size: 13px; }
  .maru-road-reference { display: grid; gap: 2px; margin-top: 4px; padding-top: 7px; border-top: 1px solid var(--maru-line); }
  .maru-road-reference small { color: var(--maru-muted); }
  .maru-requirement-checks { display: grid; gap: 5px; padding: 7px 9px; background: var(--color-surface-soft); border-radius: 8px; }
  .maru-requirement-checks dl { display: grid; gap: 4px 12px; grid-template-columns: repeat(auto-fit, minmax(min(100%, 145px), 1fr)); margin: 0; }
  .maru-requirement-checks dt { font-size: 13px; font-weight: 700; }
  .maru-requirement-checks dd { margin: 0; color: var(--maru-muted); font-size: 12px; overflow-wrap: anywhere; }
  .maru-result-row > div:first-child span { font-size: 13px; overflow-wrap: anywhere; }
  .maru-results-layout .maru-result-row .maru-actions { display: flex; gap: 6px; margin: 0; }
  @media (min-width: 821px) {
    .maru-chat .maru-results-layout { grid-template-columns: minmax(340px, 1fr) minmax(0, 1.65fr); }
  }
  .maru-chat .maru-chat-current .maru-choices { margin: 0; }
  .maru-preference-dialog {
    width: min(calc(100% - 32px), 1040px);
    max-width: none;
    max-height: 90dvh;
    box-sizing: border-box;
    padding: clamp(16px, 3vw, 32px);
    color: var(--maru-ink);
    background: var(--maru-paper);
    border: 1px solid var(--maru-line);
    border-radius: 20px;
    overflow-y: auto;
    overscroll-behavior: contain;
  }
  .maru-preference-dialog > p { margin: 8px 0 18px; line-height: 1.55; }
  .maru-chat .maru-chat-current .maru-preference-grid {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 10px;
    margin: 0 0 16px;
  }
  .maru-preference-dialog .maru-preference-grid button {
    min-height: 68px;
    padding: 10px;
    font-size: clamp(14px, 1.6vw, 17px);
    overflow-wrap: anywhere;
  }
  .maru-preference-dialog .maru-input { margin-bottom: 16px; }
  @media (max-width: 900px) {
    .maru-chat .maru-chat-current .maru-preference-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); }
  }
  @media (max-width: 600px) {
    .maru-chat .maru-chat-current .maru-preference-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .maru-preference-dialog .maru-preference-grid button { min-height: 54px; }
  }
  .maru-typing { display: flex; gap: 5px; align-items: center; height: 14px; }
  .maru-typing i { width: 6px; height: 6px; border-radius: 50%; background: var(--maru-green); }
  @media (max-width: 820px) {
    .maru-chat .maru-chat-layout-map { grid-template-columns: minmax(0, 1fr); grid-template-rows: minmax(440px, 1fr) minmax(400px, 65dvh); height: auto; }
    .maru-chat .maru-conversation { border-right: 0; }
  }
  @media (max-width: 650px) {
    .maru-chat .maru-conversation { --maru-character-width: clamp(32px, 11vw, 60px); --maru-chat-gap: 8px; }
    .maru-chat-sidebar { top: 4px; }
    .maru-commute-preview summary { padding: 4px 2px; font-size: 10px; }
    .maru-commute-count { display: none; }
    .maru-commute-preview .maru-results {
      position: absolute; z-index: 3; top: 100%; left: 0; width: min(230px, 65vw);
      border: 1px solid var(--maru-line); border-radius: 8px; background: var(--maru-paper);
    }
  }
  @media (max-width: 420px) {
    .maru-chat .maru-entrance { width: min(75%, 260px); }
    .maru-chat-header { grid-template-columns: minmax(87px, .8fr) minmax(0, 2fr); gap: 8px; }
    .maru-chat .maru-steps button { padding: 6px; }
    .maru-chat .maru-profile strong { font-size: 15px; }
    .maru-chat .maru-profile p { display: none; }
  }
  @media (prefers-reduced-motion: no-preference) {
    .maru-chat .maru-door { animation: maru-open-door 620ms ease-out both; }
    .maru-chat .maru-entrance img { animation: maru-step-in 640ms 250ms cubic-bezier(.2, .72, .2, 1) both; }
    .maru-chat .maru-welcome-copy { animation: maru-chat-in 320ms 740ms ease-out both; }
    .maru-welcome-copy p { animation: maru-chat-in 340ms 1060ms ease-out both; }
    .maru-welcome-copy p + p { animation-delay: 1450ms; }
    .maru-welcome-copy .cta-button { animation: maru-chat-in 300ms 1810ms ease-out both; }
    .maru-chat .maru-chat-greeting { animation: maru-chat-in 340ms 150ms ease-out both; }
    .maru-chat .maru-chat-greeting ~ .maru-chat-current > .maru-chat-question { animation-delay: 440ms; }
    .maru-chat-character img { animation: maru-talk 520ms ease-in-out both; }
    .maru-chat .maru-chat-exchange > .maru-chat-bubble { animation: none; }
    .maru-chat .maru-chat-exchange:last-child > .maru-chat-user,
    .maru-chat-prompt { animation: maru-chat-in 200ms ease-out both; }
    .maru-chat .maru-chat-exchange:last-child > .maru-chat-bubble,
    .maru-chat .maru-live-reply { animation: maru-chat-in 250ms 125ms ease-out both; }
    .maru-chat .maru-chat-question { animation: maru-chat-in 260ms ease-out both; }
    .maru-chat .maru-chat-transcript + .maru-chat-current > .maru-chat-question { animation-delay: 290ms; }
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
  @keyframes maru-talk {
    0%, 100% { transform: none; }
    32% { transform: translateY(-4px) rotate(-3deg); }
    65% { transform: translateY(-1px) rotate(2deg); }
  }
  @keyframes maru-typing-bounce { 0%, 70%, 100% { transform: translateY(0); opacity: .5; } 35% { transform: translateY(-4px); opacity: 1; } }
`;

function maruAcknowledgement(index, answer, lease, rankedCards) {
  switch (index) {
    case step.city:
      return "근무지는 부산 센텀시티역이군요. 그곳까지 출퇴근하기 편한 동네부터 찾아볼게요.";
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

function parseCommuteSuggestion(payload) {
  const { transportMode, maxCommuteMinutes } = payload ?? {};
  if (transportMode != null && !Object.hasOwn(commuteModeLabels, transportMode)) return null;
  if (maxCommuteMinutes != null && (!Number.isInteger(maxCommuteMinutes)
      || maxCommuteMinutes < 1 || maxCommuteMinutes > 180)) return null;
  const mode = commuteModeLabels[transportMode] ?? null;
  const range = maxCommuteMinutes == null ? null : { value: maxCommuteMinutes, unit: "분" };
  return mode || range ? { mode, range } : null;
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
    title: "공원이나 산책로에서 주로 어떻게 지내고 싶으세요?",
    choices: { "퇴근 후 가볍게 산책": "SHORT_WALK_AFTER_WORK", "주말에 길게 걷기": "LONG_WEEKEND_WALK", "반려견과 산책": "DOG_WALK" },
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
  RUNNING_ROUTE: {
    title: "어떤 곳에서 달리고 싶으세요?",
    choices: { "하천 산책로": "RIVERSIDE_ROUTE", "공원 순환 코스": "PARK_LOOP", "조명이 있는 코스": "LIGHTED_ROUTE" },
    placeholder: "예: 야간에도 밝고 길이 평평한 코스가 좋아요",
  },
};

function preferenceContextCode(id, answer) {
  if (!answer || !Object.hasOwn(preferenceContextQuestions, id)) return null;
  const { choices } = preferenceContextQuestions[id];
  const label = answer.trim().replace(/\s+/g, " ").replace(/[.!?]+$/, "");
  if (Object.hasOwn(choices, label)) return choices[label];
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

function preferenceFollowupQuestion(card, pendingContext) {
  if (!pendingContext && !card.custom && preferenceContextQuestions[card.id]) {
    const config = preferenceContextQuestions[card.id];
    return { ...config, choices: Object.keys(config.choices), kind: "context" };
  }
  if (!measuredPreference(card)) {
    return { kind: "context", title: "‘" + card.label + "’에 대해 바라는 조건을 알려주세요.",
      placeholder: "원하는 조건을 적어주세요" };
  }
  return {
    kind: "walking",
    title: (card.id === "PARK" ? "공원이나 산책로 입구" : card.label) + "까지 집에서 걸어서 최대 몇 분까지 괜찮으세요?",
    choices: ["5분 이내", "10분 이내", "15분 이내"],
    placeholder: "예: 도보 10분 이내",
  };
}

const commuteReplyMessages = {
  loading: "마루가 답변을 확인하고 있어요…",
  "login-required": "자유 입력을 해석하려면 상단 메뉴에서 로그인해 주세요. 아래 선택지도 사용할 수 있어요.",
  "rate-limited": "요청이 많아요. 잠시 후 다시 시도하거나 아래 선택지를 골라주세요.",
  error: "답변을 불러오지 못했어요. 잠시 후 다시 시도하거나 아래 선택지를 골라주세요.",
};

function savedHousingReview(conditions) {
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
  const confirmed = dealType && rooms.length === 1 && supportedRoom(rooms[0]) && validDeposit && validRent
    ? [dealType, noPreference, rooms[0], monthly ? rentBudget : depositBudget, monthly ? depositBudget : null]
    : null;

  return { items, confirmed };
}

export default function AiRecommendationPage({ flow, onFlowChange, onBack, onSaveNeighborhood, onFindListings,
  startInConversation = false, demoScenario }) {
  const {
    started = startInConversation, savedAnswers = emptyAnswers, reviewIndex = null,
    selected = null, showConditions = false, focus = false, monthlyCostLimitWon = null,
    customEnvironmentPreferences = emptyAnswers, environmentPreferenceOrder = emptyAnswers,
    environmentPreferenceDetails = emptyAnswers, environmentFollowup = null, aiCommuteInputs = {}, housingAiReply = null,
  } = flow ?? {};
  const conversationRef = useRef(null);
  const currentTurnRef = useRef(null);
  const preferenceDialog = useRef(null);
  const preferenceHeading = useRef(null);
  const commuteRequest = useRef(null);
  const centumOnly = !demoScenario;
  const questionOrder = centumOnly ? maruQuestionOrder : demoQuestionOrder;
  const journeyGroups = [
    { title: "출퇴근 조건", detail: "근무지 · 교통 · 이동 시간", steps: questionOrder.slice(0, 3) },
    { title: "주거 조건", detail: "임대 유형 · 건물 유형 · 방 구조", steps: questionOrder.slice(3, 6) },
    { title: "예산 계획", detail: "예산 · 보증금 · 월 지출", steps: questionOrder.slice(6, 9) },
    { title: "생활 환경", detail: "주변 환경 선호", steps: questionOrder.slice(9) },
  ];
  const answers = useMemo(() => {
    if (reviewIndex === null) return savedAnswers;
    if (centumOnly && reviewIndex === step.mode) return savedAnswers.slice(0, step.range);
    if (centumOnly && reviewIndex === step.range && savedAnswers[step.mode]) {
      return [savedAnswers[step.city], null, savedAnswers[step.mode]];
    }
    return savedAnswers.slice(0, reviewIndex === monthlyCostStep ? step.environment : reviewIndex);
  }, [centumOnly, reviewIndex, savedAnswers]);
  const [input, setInput] = useState("");
  const [error, setError] = useState("");
  const [greeting, setGreeting] = useState({ text: "", status: "idle" });
  const [commuteReply, setCommuteReply] = useState(null);
  const [selectedPreferences, setSelectedPreferences] = useState([]);
  const [customPreferenceCards, setCustomPreferenceCards] = useState([]);
  const [preferencePhase, setPreferencePhase] = useState("select");
  const [preferenceOrder, setPreferenceOrder] = useState([]);
  const [savedConditions] = useState(loadMoveConditions);
  const savedWorkRegion = savedConditions?.workRegion;
  const savedWorkplace = formatRegionShort(savedWorkRegion);
  const savedWorkplaceInCentum = savedWorkRegion?.sido === "부산광역시" && savedWorkRegion.sigungu === "해운대구";
  const [city, range, mode, , type] = answers;
  const done = answers.length === totalSteps;
  const showGreeting = started && centumOnly && savedAnswers.length === 0 && reviewIndex === null;
  const showServerCommute = centumOnly && !done;
  const stepAnswer = index => index === monthlyCostStep
    ? (answers.length >= step.environment && reviewIndex !== monthlyCostStep ? monthlyCostLimitWon : null)
    : answers[index];
  const questionIndex = centumOnly
    ? done ? undefined : questionOrder.find(index => stepAnswer(index) == null && !isSkipped(index, answers))
    : answers.length;
  const isCommuteQuestion = centumOnly && (questionIndex === step.mode || questionIndex === step.range);
  const isPreferenceQuestion = centumOnly && questionIndex === step.environment;
  const followupCard = isPreferenceQuestion && environmentFollowup
    ? environmentFollowup.order[environmentFollowup.replies.length] : null;
  const followupQuestion = followupCard
    ? preferenceFollowupQuestion(followupCard, environmentFollowup.pendingContext) : null;
  const showPreferencePicker = isPreferenceQuestion && !followupCard;
  const rankingPreferences = preferencePhase === "rank";
  const fadingPreferences = preferencePhase === "fading";
  const preferenceCards = [
    ...Object.entries(preferencesByKey).map(([id, [label]]) => ({
      id, label, selected: selectedPreferences.includes(id), custom: false,
    })),
    ...customPreferenceCards.map(card => ({ ...card, id: "custom:" + card.label, custom: true })),
  ];
  const selectedCards = preferenceCards.filter(card => card.selected);
  const savedHousing = savedHousingReview(savedConditions);
  const housingReview = centumOnly && questionIndex === step.lease ? savedHousing : null;
  const savedTargetRegions = savedConditions?.targetRegions?.map(formatRegionShort).filter(Boolean).join(" · ");
  const savedConditionRows = [
    savedTargetRegions && ["희망 지역", savedTargetRegions],
    savedWorkRegion && savedWorkplace && ["근무지", savedWorkplace],
    ...(savedHousing?.items ?? []),
  ].filter(Boolean);
  const journeyConditionRows = [
    ["근무지", stepAnswer(step.city) == null ? "미설정" : displayAnswer(step.city, stepAnswer(step.city))],
    ["교통수단", stepAnswer(step.mode) == null ? "미선택" : displayAnswer(step.mode, stepAnswer(step.mode))],
    ["통근 기준", stepAnswer(step.range) == null ? "미설정" : displayAnswer(step.range, stepAnswer(step.range))],
    ["계약 유형", stepAnswer(step.lease) == null ? "미선택" : displayAnswer(step.lease, stepAnswer(step.lease))],
    ["방 구조", stepAnswer(step.room) == null ? "미선택" : displayAnswer(step.room, stepAnswer(step.room))],
    ["예산", stepAnswer(step.budget) == null ? "미설정" : displayAnswer(step.budget, stepAnswer(step.budget))],
  ];
  let question = getQuestion(answers);
  if (centumOnly && questionIndex === step.city) {
    question = {
      title: savedWorkplaceInCentum ? "등록한 근무지가 센텀시티역 근처인가요?" : "새 직장은 어디에 있어요?",
      description: savedWorkplace
        ? `저장된 근무 지역은 ${savedWorkplace}이에요. 동네 추천은 현재 센텀시티역 출근 기준으로 제공해요.`
        : "현재 부산 센텀시티역으로 출근하는 경우의 동네 추천을 제공해요.",
      placeholder: "예: 부산 센텀시티역",
      choices: savedWorkplaceInCentum ? ["네, 부산 센텀시티역이에요"] : ["부산 센텀시티역"],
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
  const final = useMemo(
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
  const showQuietReference = final?.preferences.includes("QUIET_AT_NIGHT") ?? false;
  const unscoredEnvironmentCards = environmentPreferenceOrder.filter(card =>
    card.id !== "QUIET_AT_NIGHT" && !measuredPreference(card));
  const result = useNeighborhoodCandidates(started && centumOnly, city?.name, range, mode, final);
  const rows = useMemo(() => centumOnly ? result.rows : getRecommendations(answers),
    [answers, centumOnly, result.rows]);
  const mapAnswers = useMemo(() => {
    const visibleAnswers = showServerCommute ? answers.slice(0, step.mode + 1) : answers;
    return centumOnly && city?.name === centumCity.name ? [centumCity, ...visibleAnswers.slice(1)] : visibleAnswers;
  }, [answers, centumOnly, city?.name, showServerCommute]);
  const guidedChoice = demoScenario?.answers[answers.length];
  const selectedRow = rows.find(row => row.name === selected);
  const winner = rows.find(row => row.rank === 1);
  const mapLeader = centumOnly && done ? winner ?? rows.find(row => row.referenceRank === 1) : null;
  const showMap = !centumOnly || done;
  const findListings = onFindListings && (row => onFindListings({
    city: city.name, neighborhood: row.name, regionCode: row.regionCode,
    latitude: row.at?.[0], longitude: row.at?.[1], lease: type,
    building: answers[step.building], room: answers[step.room],
    budgetManwon: answers[step.budget], depositManwon: answers[step.deposit],
  }));
  const canSave = selectedRow && selectedRow.status !== "NOT_MATCHED"
    && (!demoScenario || selectedRow.name === demoScenario.neighborhood);
  const previousIndex = questionOrder.findLast(index => stepAnswer(index) != null) ?? -1;
  useEffect(() => {
    setInput("");
    setError("");
    const editingPreferences = centumOnly && reviewIndex === step.environment;
    setSelectedPreferences(editingPreferences && environmentPreferenceOrder.length
      ? environmentPreferenceOrder.filter(card => !card.custom).map(card => card.id)
      : editingPreferences ? savedAnswers[step.environment] ?? emptyAnswers : []);
    setCustomPreferenceCards(editingPreferences
      ? customEnvironmentPreferences.map(label => ({ label, selected: true })) : []);
    setPreferencePhase("select");
    setPreferenceOrder(editingPreferences ? environmentPreferenceOrder.map(card => card.id) : []);
    setCommuteReply(null);
    return () => {
      commuteRequest.current?.abort();
      commuteRequest.current = null;
    };
  }, [centumOnly, customEnvironmentPreferences, environmentPreferenceOrder, savedAnswers, reviewIndex, started, monthlyCostLimitWon]);

  useEffect(() => {
    const dialog = preferenceDialog.current;
    if (!started || !showPreferencePicker || !dialog) return;
    if (!dialog.open) dialog.showModal();
    return () => { if (dialog.open) dialog.close(); };
  }, [started, showPreferencePicker]);

  const followupCardId = followupCard?.id;
  const followupQuestionKind = followupQuestion?.kind;
  useEffect(() => {
    const thread = conversationRef.current;
    const content = thread?.querySelector(".maru-chat-body");
    if (!thread || !content) return;
    let frame;
    const scrollToLatest = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => { thread.scrollTop = thread.scrollHeight; });
    };
    const observer = new ResizeObserver(scrollToLatest);
    observer.observe(content);
    scrollToLatest();
    return () => { observer.disconnect(); cancelAnimationFrame(frame); };
  }, [started, questionIndex, followupCardId, followupQuestionKind, done, reviewIndex, showConditions, showGreeting]);

  useEffect(() => {
    setInput("");
    setError("");
  }, [followupCardId, followupQuestionKind]);

  useEffect(() => {
    if (!fadingPreferences) return;
    const delay = window.setTimeout(() => setPreferencePhase("rank"), 200);
    return () => window.clearTimeout(delay);
  }, [fadingPreferences]);

  useEffect(() => {
    if (rankingPreferences && preferenceDialog.current?.open) preferenceHeading.current?.focus();
  }, [rankingPreferences]);

  useEffect(() => {
    if (!showGreeting) return;
    const controller = new AbortController();
    setGreeting({ text: "", status: "loading" });
    readMaruReply("시작하기", controller.signal, fragment => {
      if (!controller.signal.aborted) {
        setGreeting(current => ({ ...current, text: current.text + fragment }));
      }
    }).then(status => {
      if (!controller.signal.aborted) setGreeting(current => ({ ...current, status }));
    }).catch(() => {
      if (!controller.signal.aborted) setGreeting({ text: "", status: "error" });
    });
    return () => controller.abort();
  }, [showGreeting]);

  function submit(value) {
    if (centumOnly && questionIndex === step.city) {
      const workplace = value.trim().replace(/\s+/g, "");
      if (!["부산센텀시티역", "부산센텀시티", "센텀시티역", "센텀시티", "네,부산센텀시티역이에요"].includes(workplace)) {
        setError("지금은 센텀시티역 기준으로 조회할 수 있어요. 부산 센텀시티역을 선택해 주세요.");
        return;
      }
      onFlowChange({ savedAnswers: [centumCity], aiCommuteInputs: {}, reviewIndex: null, selected: null, focus: false });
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
      onFlowChange({ monthlyCostLimitWon: limit, reviewIndex: reviewIndex === step.environment ? reviewIndex : null,
        selected: null, showConditions: false, focus: false });
      return;
    }
    const next = addAnswer(answers, value);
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
    const leaseChanged = centumOnly && questionIndex === step.lease && next[step.lease] !== savedAnswers[step.lease];
    onFlowChange({ savedAnswers: next, reviewIndex: null, selected: null, focus: false,
      ...(leaseChanged ? { monthlyCostLimitWon: null } : {}),
      ...(questionIndex === step.lease ? { housingAiReply: null } : {}) });
  }

  function dismissCommuteReply() {
    commuteRequest.current?.abort();
    commuteRequest.current = null;
    setCommuteReply(null);
  }

  function saveCommute(suggestion, aiInput = null) {
    const inputs = { ...aiCommuteInputs };
    if (suggestion.mode) inputs[step.mode] = aiInput ? { message: aiInput } : null;
    if (suggestion.range) inputs[step.range] = aiInput ? { message: suggestion.mode ? null : aiInput } : null;
    setInput("");
    setCommuteReply(null);
    onFlowChange({
      savedAnswers: commuteAnswers(city, suggestion.range ?? range, suggestion.mode ?? mode),
      aiCommuteInputs: inputs, reviewIndex: null, selected: null, focus: false,
    });
  }

  async function interpretReply(message, purpose = "commute", housingContext) {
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
      }, parsed => { suggestion = parsed; }, purpose, housingContext);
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

  function acceptSavedHousingConditions(changes = {}, aiInput = null) {
    if (!housingReview?.confirmed) return;
    const [lease, building, room, budget, deposit] = housingReview.confirmed;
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
        monthly ? nextDeposit ?? deposit : null],
      housingAiReply: aiInput ? { prompt: aiInput, text: acknowledgement } : null,
      reviewIndex: null, selected: null, focus: false, monthlyCostLimitWon: null,
    });
  }

  function submitInput(event) {
    event.preventDefault();
    const typed = input.trim();
    if (!typed || commuteRequest.current) return;
    if (housingReview?.confirmed && !["월세", "전세"].includes(typed)) {
      const [lease, , room, budget, deposit] = housingReview.confirmed;
      const monthly = lease === "월세";
      interpretReply(typed, "housing", {
        leaseType: monthly ? "MONTHLY" : "JEONSE",
        roomType: roomTypes[room] ?? null,
        depositWon: toWon(monthly ? deposit : budget),
        monthlyRentWon: monthly ? toWon(budget) : null,
      });
      return;
    }
    const value = isCommuteQuestion && questionIndex === step.mode && combinedTransitInput.test(typed)
      ? "버스+지하철" : typed;
    if (isCommuteQuestion && questionIndex === step.mode && plainCommuteDuration.test(value)) {
      const next = addAnswer([city], value);
      if (!next) {
        setError("30분이나 1시간 30분처럼 유효한 편도 시간을 입력해 주세요.");
        return;
      }
      saveCommute({ range: next[step.range] });
      return;
    }
    const isShortcut = questionIndex === step.mode
      ? Object.hasOwn(transportModes, value) : plainCommuteDuration.test(value);
    if (isCommuteQuestion && !isShortcut) {
      interpretReply(value);
      return;
    }
    dismissCommuteReply();
    submit(value);
  }

  function addCustomPreference(event) {
    event.preventDefault();
    const label = input.trim();
    if (!label) return;

    selectCustomPreference(label);
    setInput("");
  }

  function selectCustomPreference(label) {
    setCustomPreferenceCards(previous => {
      if (previous.some(card => card.label === label)) {
        return previous.map(card => card.label === label ? { ...card, selected: true } : card);
      }
      return [...previous, { label, selected: true }];
    });
  }

  function beginPreferenceRanking() {
    const typed = input.trim();
    if (!selectedCards.length && !typed) {
      savePreferences([]);
      return;
    }

    const selectedIds = new Set(selectedCards.map(card => card.id));
    if (typed) {
      selectCustomPreference(typed);
      selectedIds.add("custom:" + typed);
      setInput("");
    }
    setPreferenceOrder(previous => previous.filter(id => selectedIds.has(id)));
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    setPreferencePhase(reduceMotion || selectedIds.size === preferenceCards.length ? "rank" : "fading");
  }

  function togglePreferenceCard(card) {
    if (rankingPreferences) {
      setPreferenceOrder(previous => previous.includes(card.id)
        ? previous.filter(id => id !== card.id) : [...previous, card.id]);
    } else if (card.custom) {
      setCustomPreferenceCards(previous => previous.map(item =>
        item.label === card.label ? { ...item, selected: !item.selected } : item));
    } else {
      setSelectedPreferences(previous => previous.includes(card.id)
        ? previous.filter(id => id !== card.id) : [...previous, card.id]);
    }
  }

  function finishPreferenceRanking() {
    const selectedById = new Map(selectedCards.map(card => [card.id, card]));
    const ordered = preferenceOrder.map(id => selectedById.get(id)).filter(Boolean);
    if (ordered.length !== selectedCards.length) return;
    if (!ordered.length) {
      savePreferences([]);
      return;
    }
    preferenceDialog.current?.close();
    onFlowChange({
      environmentFollowup: {
        order: ordered.map(({ id, label, custom }) => ({ id, label, custom })),
        replies: [],
      },
    });
  }

  function savePreferenceFollowup(answer, confirmedMinutes = null) {
    if (!followupCard) return;
    const { order, replies, pendingContext } = environmentFollowup;
    const note = answer.trim() || null;
    let contextAnswer = pendingContext?.answer ?? null;
    let maxWalkMinutes = confirmedMinutes;
    if (followupQuestion.kind === "context") {
      contextAnswer = note;
      const context = preferenceContextCode(followupCard.id, contextAnswer);
      if (measuredPreference(followupCard) && context !== (followupQuestion.skipWalkingFor ?? undefined)) {
        onFlowChange({ environmentFollowup: { order, replies, pendingContext: { answer: note } } });
        return;
      }
    } else if (note && maxWalkMinutes === null) {
      const walk = note.match(/^(?:도보\s*|걸어서\s*)?([1-9]\d{0,2})\s*분\s*(?:(?:이내|까지|정도|이하|안)|이면\s*(?:좋아요|돼요|괜찮아요))?[.!]?$/);
      if (!walk) {
        interpretReply(note, "walking");
        return;
      }
      maxWalkMinutes = Number(walk[1]);
    }
    dismissCommuteReply();
    const next = [...replies, {
      id: followupCard.id,
      maxWalkMinutes,
      contextAnswer,
      note: [contextAnswer, followupQuestion.kind === "walking" ? note : null].filter(Boolean).join(" · ") || null,
    }];
    if (next.length === order.length) {
      savePreferences(order, next);
      return;
    }
    onFlowChange({ environmentFollowup: { order, replies: next } });
  }

  function previousPreferenceFollowup() {
    dismissCommuteReply();
    const { order, replies, pendingContext } = environmentFollowup;
    if (pendingContext) {
      onFlowChange({ environmentFollowup: { order, replies } });
      return;
    }
    if (replies.length > 0) {
      onFlowChange({ environmentFollowup: { order, replies: replies.slice(0, -1) } });
      return;
    }
    setSelectedPreferences(order.filter(card => !card.custom).map(card => card.id));
    setCustomPreferenceCards(order.filter(card => card.custom).map(card => ({ label: card.label, selected: true })));
    setPreferencePhase("rank");
    setPreferenceOrder(order.map(card => card.id));
    onFlowChange({ environmentFollowup: null });
  }

  function savePreferences(ordered, details = []) {
    const custom = ordered.filter(card => card.custom).map(card => card.label);
    const preferences = [...new Set(ordered.map(measuredPreference).filter(Boolean))];

    preferenceDialog.current?.close();
    onFlowChange({
      savedAnswers: [...answers, preferences],
      customEnvironmentPreferences: custom,
      environmentPreferenceOrder: ordered,
      environmentPreferenceDetails: details,
      environmentFollowup: null,
      reviewIndex: null,
      selected: null,
      focus: false,
    });
  }

  function edit(index) {
    dismissCommuteReply();
    onFlowChange({ reviewIndex: index, environmentFollowup: null, selected: null, showConditions: false, focus: false });
  }

  function nextReviewedStep() {
    const laterSteps = questionOrder.slice(questionOrder.indexOf(reviewIndex) + 1);
    const nextIndex = laterSteps.find(index => index === monthlyCostStep ? monthlyCostLimitWon != null : savedAnswers[index] != null);
    onFlowChange({ reviewIndex: nextIndex ?? null });
  }

  function restart() {
    dismissCommuteReply();
    onFlowChange({ started: Boolean(demoScenario), savedAnswers: [], aiCommuteInputs: {}, housingAiReply: null, customEnvironmentPreferences: [],
      environmentPreferenceOrder: [], environmentPreferenceDetails: [], environmentFollowup: null,
      reviewIndex: null, selected: null, showConditions: false, focus: false, monthlyCostLimitWon: null });
  }

  function select(name) {
    const focusCandidate = Boolean(done && name);
    if (name === selected && focus === focusCandidate) return;
    if (name && name !== selected) recordRecentRegion(name, "maru");
    onFlowChange({ selected: name, focus: focusCandidate }, !done || name === selected);
  }

  const stepsNavigation = <nav className="maru-steps" aria-label="추천 조건">{questionOrder.map(index => isSkipped(index, answers) ? null : <button type="button" key={index}
    aria-current={index === questionIndex ? "step" : undefined}
    disabled={index === monthlyCostStep ? answers.length < step.environment : answers[index] == null} onClick={() => edit(index)}>
    {index === monthlyCostStep ? "월 지출" : centumOnly && index === step.range ? "편도 시간" : names[index]}
  </button>)}</nav>;

  return <section className="maru-flow maru-chat" aria-label="맞춤 분석">
    <style>{maruChatStyles}</style>
    {!started ? <div className="maru-welcome">
      <div className="maru-entrance"><span className="maru-door" aria-hidden="true" />
        <img src={maruImage} alt="지도를 들고 인사하는 마루" />
      </div>
      <div className="maru-welcome-copy"><small>마루</small><h1>안녕하세요, 마루예요!</h1>
        <p>어디로 이사하시나요? 새 직장 근처에서 살 만한 동네를 같이 찾아봐요.</p>
        <p>통근 조건과 집 예산에 맞는 동네를 찾고, 공원·편의점 같은 생활환경 선호까지 반영해 추천해요.</p>
        <button type="button" className="maru-primary cta-button" onClick={() => onFlowChange({ started: true })}>자, 그럼 시작해볼까요?</button>
      </div>
    </div> : <div className={"maru-layout" + (showMap ? " maru-chat-layout-map" : " maru-journey-chat") + (done ? " maru-results-layout" : "")}
      style={showMap ? undefined : { gridTemplateColumns: "minmax(0, 1fr)" }}>
      <aside className="maru-conversation" aria-label="마루와 대화">
        <header className="maru-chat-header">
          {!showMap && <div className="maru-journey-heading">
            <div><small>맞춤 분석 · 나에게 맞는 동네 찾기</small><h1>마루와 함께, 나에게 맞는 동네 찾기</h1></div>
            <strong>{questionOrder.filter(index => stepAnswer(index) != null).length} / {questionOrder.length} <span>답변 완료</span></strong>
          </div>}
          <div className="maru-profile">{done && <img src={maruImage} alt="" />}
            <div><strong>마루</strong><p>{done ? "동네 추천 결과" : "이사할 동네를 같이 찾아요"}</p></div></div>
          {!showMap && <div className="maru-journey-progress" aria-label="맞춤 분석 진행 단계">{journeyGroups.map((group, groupIndex) => {
            const completed = group.steps.filter(index => stepAnswer(index) != null).length;
            return <div className={group.steps.includes(questionIndex) ? "maru-journey-group is-current" : "maru-journey-group"} key={group.title}>
              <span className="maru-journey-number">{groupIndex + 1}</span>
              <div><strong>{group.title}</strong><small>{group.detail}</small><i style={{ width: `${group.steps.length ? completed / group.steps.length * 100 : 0}%` }} /></div>
              <span>{completed} / {group.steps.length}</span>
            </div>;
          })}</div>}
          {showMap ? stepsNavigation : <details className="maru-journey-edit"><summary>이전 답변 수정</summary>{stepsNavigation}</details>}
          <div className="maru-actions" role="group" aria-label="맞춤 분석 조작">
            {done && <button type="button" aria-expanded={showConditions} onClick={() => onFlowChange({ showConditions: !showConditions }, true)}>{showConditions ? "조건 접기" : "조건 보기"}</button>}
            {previousIndex >= 0 && !followupCard && <button type="button" onClick={() => edit(previousIndex)}>이전 단계</button>}
            <button type="button" onClick={restart}>다시 시작</button>
            <button type="button" onClick={onBack}>{onSaveNeighborhood ? "이사 여정으로 돌아가기" : "매물 추천"}</button>
          </div>
        </header>
        <div ref={conversationRef} className="maru-chat-thread"><div className="maru-chat-body">
          {!done && <aside className="maru-chat-sidebar" aria-label="마루와 추천 조건">
            {showMap && <figure className="maru-chat-character">
              <img key={`${followupCardId ?? questionIndex}-${commuteReply?.status === "done"}`}
                src={maruImage} alt="대화하는 마루" />
            </figure>}
            <section className="maru-saved-conditions" aria-labelledby="maru-saved-conditions-title">
              <h3 id="maru-saved-conditions-title">나의 이사 조건</h3>
              <p>답변에 따라 조건이 자동으로 업데이트돼요</p>
              <div className="maru-condition-section">
                <h4>이번 여정에서 설정</h4>
                <dl>{journeyConditionRows.map(([label, value]) => (
                  <div key={label}><dt>{label}</dt><dd>{value}</dd></div>
                ))}</dl>
              </div>
              <div className="maru-condition-section">
                <h4>기존 저장 정보</h4>
                {savedConditionRows.length ? <dl>{savedConditionRows.map(([label, value]) => (
                  <div key={label}><dt>{label}</dt><dd>{value}</dd></div>
                ))}</dl> : <p>저장된 기본정보가 없어요.</p>}
              </div>
            </section>
            {showServerCommute && mode && range && <details className="maru-commute-preview">
              <summary>통근 후보{result.status === "ready" &&
                <small className="maru-commute-count">{result.rows.length}곳</small>}</summary>
              <CommuteCandidateList result={result} onEditRange={() => edit(step.range)} onEditWorkplace={() => edit(step.city)} />
            </details>}
          </aside>}
          <div className="maru-chat-content">
        {!showMap && <div className="maru-chat-partner"><img src={maruImage} alt="" /><div><strong>마루 <span>· 이사 파트너</span></strong><p>차근차근 답하면 맞춤 동네를 찾아드려요</p></div><small>답변 저장됨</small></div>}
        {showGreeting && (
          <div className="maru-question maru-chat-bubble maru-chat-greeting" role="status">
            <p>{greeting.text || (greetingMessages[greeting.status] ?? "마루가 인사를 준비하고 있어요…")}</p>
          </div>
        )}
        {demoScenario && <div className="maru-lh"><strong>서울에서 부산으로 이사하는 발표 예시</strong></div>}
        {city && !done && <div className="maru-lh"><strong>{city.name} LH 공공임대</strong><p>접수 상태 미확인</p><a href="https://apply.lh.or.kr/" target="_blank" rel="noreferrer">공고 확인</a></div>}
        {(!done || showConditions) && (answers.length > 0 || environmentFollowup?.replies.length > 0) &&
          <ol className="maru-chat-transcript" aria-label="마루와 나눈 대화">
            {questionOrder.map(index => {
              const answer = stepAnswer(index);
              if (answer == null) return null;
              const aiInput = aiCommuteInputs[index];
              const label = aiInput?.message ?? (index === step.city && centumOnly ? centumWorkplace.name
                : index === step.environment && environmentPreferenceOrder.length
                  ? environmentPreferenceOrder.map(card => card.label).join(" · ")
                  : displayAnswer(index, answer));
              return <li key={index} className="maru-chat-exchange">
                <div className="maru-chat-user"><p>{label}</p></div>
                <div className="maru-question maru-chat-bubble">
                  <p>{maruAcknowledgement(index, answer, type, environmentPreferenceOrder)}</p>
                </div>
              </li>;
            })}
            {(environmentFollowup?.replies ?? (done ? environmentPreferenceDetails : [])).map(detail => {
              const card = (environmentFollowup?.order ?? environmentPreferenceOrder).find(item => item.id === detail.id);
              if (!card || !detail.note) return null;
              return <li key={detail.id} className="maru-chat-exchange">
                <div className="maru-chat-user"><p>{detail.note}</p></div>
                <div className="maru-question maru-chat-bubble"><p>{detail.maxWalkMinutes != null
                  ? `도보 최대 ${detail.maxWalkMinutes}분까지 괜찮으시군요. 그 안에 있는 시설만 이 조건을 충족한 것으로 볼게요.`
                  : "알려주신 조건은 함께 메모해 둘게요."}</p></div>
              </li>;
            })}
          </ol>}
        {housingAiReply && stepAnswer(step.lease) != null && (!done || showConditions) &&
          <div className="maru-chat-exchange">
            <div className="maru-chat-user"><p>{housingAiReply.prompt}</p></div>
            <div className="maru-question maru-chat-bubble"><p>{housingAiReply.text}</p></div>
          </div>}
        <div ref={currentTurnRef} className="maru-chat-current">
        {done ? <>
          {centumOnly ? <>
            {unscoredEnvironmentCards.length > 0 &&
              <p role="status">현재 점수 미반영 · {unscoredEnvironmentCards.map(card => card.label).join(", ")}. 동네별 비교 자료가 필요한 항목이에요.</p>}
            <FinalCandidateList result={result} type={type} selected={selected} onSelect={select} onFindListings={findListings}
              environmentOrder={environmentPreferenceOrder} showQuietReference={showQuietReference}
              onEdit={() => edit(!supportedRoom(answers[step.room]) ? step.room : final === null ? step.environment : step.range)} />
            {result.status === "ready" && <ServerRecommendationReason rows={rows} environmentOrder={environmentPreferenceOrder} />}
          </> : <>
            <DemoRecommendationReason winner={winner} answers={answers} />
            <CandidateList rows={rows} mode={mode} type={type} done selected={selected} onSelect={select} onEditRange={() => edit(step.range)} inConversation />
          </>}
          {onSaveNeighborhood && canSave && (
            <button type="button" className="maru-primary" onClick={() => onSaveNeighborhood({
              city: city.name,
              name: selectedRow.name,
              conditions: [answerLabel(step.range, answers[step.range]), mode, type].join(" · "),
            })}>
              {selectedRow.name}을 이사계획에 저장
            </button>
          )}
          {demoScenario && selectedRow && !canSave && <p className="maru-reason">이 동네의 상세 정보도 볼 수 있어요. 집 비교와 계약서 시연은 우동에서 이어져요.</p>}
        </> : question && <>
          <div className="maru-question maru-chat-bubble maru-chat-question" key={followupCard ? followupCard.id + "-" + followupQuestion.kind : questionIndex} aria-live="polite">
            <h2>{followupCard ? followupQuestion.title
              : housingReview ? "저장된 주택 조건으로 찾아볼까요?"
              : isPreferenceQuestion ? "이제 동네에서 어떻게 지내고 싶은지 알려주세요" : question.title}</h2>
            <p>{followupCard ? followupQuestion.kind === "walking"
              ? "시설까지 걸어가는 시간이에요. 정하지 않았다면 건너뛸 수 있어요."
              : "아래에서 고르거나 직접 답할 수 있어요."
              : housingReview ? housingReview.confirmed ? "이 조건으로 계속하거나 아래에서 다시 고를 수 있어요."
              : "저장된 조건을 참고하고, 필요한 조건은 아래 질문에서 골라주세요."
              : isPreferenceQuestion ? "집 근처에 있으면 좋은 곳이나 중요하게 보는 환경을 골라주세요. 여러 개 고를 수 있어요."
              : centumOnly && answers.length === step.room ? "선호하는 방 구조를 하나 골라주세요."
              : centumOnly && answers.length === step.building ? "개별 매물을 볼 때 확인할 건물 유형이에요." : question.description}</p>
            {housingReview && <Facts items={housingReview.items} />}
            {housingReview?.confirmed && <button type="button" className="maru-primary"
              onClick={() => { dismissCommuteReply(); acceptSavedHousingConditions(); }}>
              저장된 주택 조건으로 계속
            </button>}
            {reviewIndex !== null && <p><strong>이전에 입력한 답변</strong> · {displayAnswer(
              reviewIndex, reviewIndex === monthlyCostStep ? monthlyCostLimitWon : savedAnswers[reviewIndex],
            )}</p>}
          </div>
          {!followupCard && <div className="maru-actions maru-choices">
            {showPreferencePicker ? (
              <button type="button" className="maru-primary" onClick={() => preferenceDialog.current?.showModal()}>
                생활환경 선호 고르기
              </button>
            ) : question.choices.map(choice => (
              <button type="button" key={choice} onClick={() => { dismissCommuteReply(); submit(choice); }}>{choice}</button>
            ))}
          </div>}
          {followupCard && <>
            {followupQuestion.choices && <div className="maru-choices">
              {followupQuestion.choices.map(choice => <button type="button" key={choice}
                disabled={commuteReply?.status === "loading"} onClick={() => savePreferenceFollowup(choice)}>
                {choice}
              </button>)}
            </div>}
            <div className="maru-actions maru-choices">
              <button type="button" onClick={previousPreferenceFollowup}>
                {environmentFollowup.pendingContext || environmentFollowup.replies.length ? "이전 선호 질문" : "우선순위로 돌아가기"}
              </button>
              <button type="button" onClick={() => savePreferenceFollowup("")}>건너뛰기</button>
            </div>
          </>}
          {showPreferencePicker && (
            <dialog ref={preferenceDialog} className="maru-preference-dialog" aria-labelledby="maru-preference-title">
              <div className="maru-actions" style={{ justifyContent: "space-between", alignItems: "center" }}>
                <h2 ref={preferenceHeading} id="maru-preference-title" tabIndex={-1}>
                  {rankingPreferences ? "생활환경 우선순위 정하기" : "사용자에게 보여줄 선택지"}
                </h2>
                <button type="button" onClick={() => preferenceDialog.current?.close()}>닫기</button>
              </div>
              <p>{rankingPreferences ? "중요한 순서대로 카드를 눌러주세요. 번호가 있는 카드를 다시 누르면 순위가 빠져요."
                : "집 근처에 어떤 곳이 있으면 편할까요? 여러 개 골라도 돼요. ‘현재 점수 미반영’ 항목도 선택할 수 있어요. 일부 항목은 참고 정보만 보여줘요."}</p>
              <div className="maru-choices maru-preference-grid">
                {(rankingPreferences ? selectedCards : preferenceCards).map(card => {
                  const priority = rankingPreferences ? preferenceOrder.indexOf(card.id) + 1 : 0;
                  const name = card.label + (card.custom ? " 직접 입력" : "");
                  return <button type="button" key={card.id}
                    aria-pressed={rankingPreferences ? priority > 0 : card.selected}
                    aria-label={priority ? priority + "순위 " + name : name}
                    disabled={fadingPreferences} onClick={() => togglePreferenceCard(card)}
                    style={{ opacity: fadingPreferences && !card.selected ? 0 : 1, transition: "opacity 180ms ease-out" }}>
                    {priority > 0 && <strong style={{ marginRight: "6px" }}>{priority}순위</strong>}
                    {card.label}
                    {!measuredPreference(card) && <small style={{ display: "block" }}>
                      {card.id === "QUIET_AT_NIGHT" ? "참고 정보" : "현재 점수 미반영"}
                    </small>}
                  </button>;
                })}
              </div>
              {!rankingPreferences && <form className="maru-input" onSubmit={addCustomPreference}>
                <input value={input} onChange={event => setInput(event.target.value)} maxLength={60} disabled={fadingPreferences}
                  aria-label="생활환경 선호 직접 입력" placeholder="예: 가까운 반려견 놀이터" />
                <button type="submit" disabled={fadingPreferences || !input.trim()}>카드 추가</button>
              </form>}
              <div className="maru-actions maru-choices">
                {rankingPreferences ? <>
                  <button type="button" onClick={() => setPreferencePhase("select")}>다시 고르기</button>
                  <button type="button" className="maru-primary" disabled={preferenceOrder.length !== selectedCards.length}
                    onClick={finishPreferenceRanking}>우선순위 저장</button>
                </> : <>
                  <button type="button" disabled={fadingPreferences} onClick={() => savePreferences([])}>건너뛰기</button>
                  <button type="button" className="maru-primary" disabled={fadingPreferences}
                    onClick={beginPreferenceRanking}>선택 완료</button>
                </>}
              </div>
            </dialog>
          )}
          {(isCommuteQuestion || followupCard || housingReview?.confirmed) && commuteReply && (<>
            <div className="maru-chat-user maru-chat-prompt"><p>{commuteReply.prompt}</p></div>
            <div className="maru-question maru-chat-bubble maru-live-reply">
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
          {reviewIndex !== null && !followupCard && <div className="maru-actions maru-choices"><button type="button" onClick={nextReviewedStep}>기존 답변으로 다음</button></div>}
          {error && <p className="maru-reason" role="status">{error}</p>}
        </>}
        </div>
        </div></div></div>
        {!done && question && (!isPreferenceQuestion || followupCard) && (
          <div className="maru-composer">
            <form className="maru-input maru-composer-fields" onSubmit={followupCard ? event => {
              event.preventDefault();
              if (input.trim()) savePreferenceFollowup(input);
            } : submitInput}>
              <input value={input} onChange={event => setInput(event.target.value)} maxLength={140}
                aria-label={followupCard ? "생활환경 후속 답변" : "마루에게 답하기"}
                placeholder={housingReview?.confirmed ? "예: 그대로 해줘, 보증금만 800만 원으로 낮춰줘" : followupQuestion?.placeholder ?? question.placeholder} />
              <button type="submit" className="maru-primary maru-send-button" aria-label={reviewIndex === null || followupCard ? "답변 보내기" : "답변 수정하기"}
                disabled={commuteReply?.status === "loading" || !input.trim()}>
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m21 3-7.5 18-3.7-7.8L2 9.5 21 3Z" /><path d="m9.8 13.2 5-5" /></svg>
              </button>
            </form>
          </div>
        )}
      </aside>
      {showMap && <div className="maru-stage">
        <MaruMap answers={mapAnswers} rows={rows} selected={selected ?? mapLeader?.name}
          focusNeighborhood={Boolean(selected && focus)} onAnswer={submit} onSelect={select}
          facilityPreferences={[...new Set(environmentPreferenceOrder.map(measuredPreference).filter(Boolean))]}
          facilityProgress={result.facilityProgress ?? emptyCandidates}
          showConditions={showConditions} centumOnly={centumOnly}
          analyzing={centumOnly && done && result.status === "loading"}
          showCandidateCount={!centumOnly || result.status === "ready"} />
        {done && selectedRow ? <Detail key={selectedRow.name} row={selectedRow} rows={rows} answers={answers}
          onSelect={select} focus={focus} onZoom={() => onFlowChange({ focus: !focus }, true)} onFindListings={findListings} />
          : !done && mode && range && <CandidateList rows={rows} mode={mode} type={type} done={false} selected={selected} onSelect={select} onEditRange={() => edit(step.range)} />}
      </div>}
    </div>}
  </section>;
}

