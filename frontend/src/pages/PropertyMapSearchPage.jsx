// 매물 지도 검색 화면을 표시합니다.
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Skeleton, { SkeletonText } from "../components/Skeleton";
import { FiCrosshair, FiMapPin, FiSearch, FiX } from "react-icons/fi";
import { MdAccountBalance, MdDirectionsCar, MdDirectionsWalk, MdExpandMore, MdFitnessCenter, MdLocalGroceryStore, MdLocalHospital, MdLocalLaundryService, MdPark, MdSchool, MdShoppingBag, MdStore, MdSubway } from "react-icons/md";
import PropertyPinMap from "../components/PropertyPinMap";
import MaruSampleReviews from "../features/maru/MaruSampleReviews";
import PageHeader from "../components/PageHeader";
import { MAX_COMPARE, distanceMeters, formatManwon, getFallbackLocation } from "../data/mapListingData";
import { cities, noPreference } from "../data/maruRecommendation";
import { REGIONS } from "../data/regions";
import { findRegionLabel } from "../utils/kakaoRegion";
import { loadKakaoMaps } from "../utils/loadKakaoMaps";
import { FACILITY_TYPES, LIFESTYLE_FACILITY_TYPES, SEARCH_RADIUS, fetchNearbyFacilities, formatDistance } from "../utils/nearbyFacilities";
import { loadRecentRegions, recordRecentRegion, recordRegionComparison } from "../utils/recentRegionsStore";
import { loadListings, loadMaruListingResults } from "../utils/loadListings";
import { listingToHome } from "../features/journey/listingToHome";
import { distinctTitles } from "../features/journey/distinctTitles";
import "./PropertyMapSearchPage.css";

const facilityIcons = {
  subway: MdSubway,
  mart: MdLocalGroceryStore,
  hospital: MdLocalHospital,
  public: MdAccountBalance,
  university: MdSchool,
  park: MdPark,
  bungeoppang: MdStore,
  station: MdSubway,
  walk: MdDirectionsWalk,
  fitness: MdFitnessCenter,
  laundry: MdLocalLaundryService,
  daiso: MdShoppingBag,
};

const noPlaceText = `${SEARCH_RADIUS / 1000}km 안에 없음`;

function FacilityList({ state, facilityTypes, onRetry }) {
  if (!state || state.status === "loading") {
    return <ul className="facility-list">{facilityTypes.map((type) => <li className="facility-skeleton" key={type.key} aria-hidden="true"><i /><span /></li>)}</ul>;
  }
  if (state.status === "error") {
    return (
      <div className="facility-error">
        <p>{state.message}</p>
        {onRetry && <button type="button" onClick={onRetry}>다시 시도</button>}
      </div>
    );
  }
  return (
    <ul className="facility-list">
      {facilityTypes.map((type) => {
        const item = state.items.find((facility) => facility.key === type.key) ?? { ...type, place: null };
        const Icon = facilityIcons[item.key];
        return (
          <li key={item.key} className={item.place ? "" : "empty"}>
            <span className={`facility-icon ${item.key}`}><Icon aria-hidden="true" /></span>
            <span className="facility-main">
              <small>{item.label}</small>
              {item.place
                ? <a href={item.place.url} target="_blank" rel="noreferrer">{item.place.name}</a>
                : <b>{noPlaceText}</b>}
            </span>
            {item.place && (
              <span className="facility-travel">
                <strong>{formatDistance(item.place.distance)}</strong>
                <span><MdDirectionsWalk aria-label="도보" />{item.place.walk}분<MdDirectionsCar aria-label="차량" />{item.place.drive}분</span>
              </span>
            )}
          </li>
        );
      })}
    </ul>
  );
}

// "granted" | "prompt" | "denied". 권한 조회를 지원하지 않는 브라우저는 "prompt"로 봅니다.
async function getLocationPermission() {
  try {
    const result = await navigator.permissions.query({ name: "geolocation" });
    return result.state;
  } catch {
    return "prompt";
  }
}

const DEFAULT_QUERY = "종각역";
const isRealRental = item => item?.sourceKind === "RENTAL_TRANSACTION";
const hasCoordinates = item => Number.isFinite(item?.lat) && Number.isFinite(item?.lng);
const monthlyCost = item => Number.isFinite(item.rent) && Number.isFinite(item.maintenance) ? item.rent + item.maintenance : null;
const roomDescription = item => item.roomType ?? (item.estimatedRoomType ? `미확인 · ${item.estimatedRoomType} 추정` : "미확인");
const formatKnown = (value, format) => value == null ? "미확인" : format(value);
const rentalSourceLabel = item => isRealRental(item) ? `실거래 사례${item.contractDate ? " · " + item.contractDate + " 계약" : " · 계약일 미확인"}` : "예시 매물";

function fallbackForQuery(query) {
  const fallback = getFallbackLocation(query);
  return query.includes(fallback.address) ? { ...fallback, query } : null;
}

function listingRegion(address) {
  const [province, district, town, local] = (address || "").trim().split(/\s+/);
  const region = REGIONS.find(item => item.sido === province || item.short.includes(province));
  if (!region || !district) return null;
  const parts = [district];
  if (/[구동읍면리가]$/.test(town || "")) parts.push(town);
  if (town?.endsWith("구") && /[동읍면리가]$/.test(local || "")) parts.push(local);
  const name = parts.join(" ");
  return { city: region.short.includes(province) ? province : region.short[0], name };
}

const compareRows = [
  { label: "보증금", value: (item) => item.deposit, format: formatManwon, better: "low", bestLabel: "최저" },
  { label: "월세", value: (item) => item.rent, format: (value) => `${value}만`, better: "low", bestLabel: "최저" },
  { label: "관리비", value: (item) => item.maintenance, format: (value) => `${value}만`, better: "low", bestLabel: "최저" },
  { label: "월 고정비", hint: "월세 + 관리비", value: monthlyCost, format: (value) => `${value}만`, better: "low", bestLabel: "최저", emphasis: true },
  { label: "전용면적", value: (item) => item.area, format: (value) => `${value}㎡`, better: "high", bestLabel: "최대" },
  { label: "방 구조", value: roomDescription },
  { label: "출처", value: rentalSourceLabel },
  { label: "층수", value: (item) => item.floor, format: (value) => `${value}층` },
  { label: "준공", value: (item) => item.builtYear, format: (value) => `${value}년`, better: "high", bestLabel: "최신" },
  { label: "검색 위치까지", value: (item) => item.walkMinutes, format: (value) => `도보 ${value}분`, better: "low", bestLabel: "최단" },
  { label: "예시 점수", journeyLabel: "생활환경 점수", value: (item) => item.lifestyleScore ?? (isRealRental(item) ? null : item.score), format: (value) => `${value}점`, better: "high", bestLabel: "최고" },
  { label: "옵션", value: (item) => item.options?.length ? item.options.join(" · ") : null },
];

function getBestValue(row, items) {
  if (!row.better || items.length < 2) return null;
  const values = items.map(row.value);
  if (values.some(value => !Number.isFinite(value)) || new Set(values).size < 2) return null;
  return row.better === "low" ? Math.min(...values) : Math.max(...values);
}


export function ListingComparisonTable({ selected, facilitiesById, showListing, toggleListing, journey = false }) {
  return (
    <div className="map-compare-scroll">
      <table className="map-compare-table">
        <thead>
          <tr>
            <th scope="col">항목</th>
            {selected.map((item, index) => (
              <th scope="col" key={item.id}>
                <div className="map-compare-title">
                  <i>{journey ? String.fromCharCode(65 + index) : index + 1}</i>
                  <div>
                    <button type="button" className="map-compare-name" onClick={() => showListing(item)}>{item.title}</button>
                    <small>{item.location ?? item.address}</small>
                  </div>
                  {toggleListing && <button type="button" className="map-compare-remove" aria-label={`${item.title} 선택 해제`} onClick={() => toggleListing(item)}><FiX aria-hidden="true" /></button>}
                </div>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {compareRows.map((row) => {
            const best = getBestValue(row, selected);
            return (
              <tr key={row.label} className={row.emphasis ? "emphasis" : ""}>
                <th scope="row">{(journey || selected.some(isRealRental)) && row.journeyLabel ? row.journeyLabel : row.label}{row.hint && <small>{row.hint}</small>}</th>
                {selected.map((item) => {
                  const value = row.value(item);
                  const isBest = best !== null && value === best;
                  return (
                    <td key={item.id} className={isBest ? "best" : ""}>
                      {value == null ? "미확인" : row.format ? row.format(value) : value}
                      {isBest && <em data-award={row.bestLabel}>{row.bestLabel}</em>}
                    </td>
                  );
                })}
              </tr>
            );
          })}
          <tr className="map-compare-group">
            <th scope="rowgroup" colSpan={1 + selected.length}>
              주요시설까지 거리 <small>직선거리 기준 · 도보/차량 시간은 추정치</small>
            </th>
          </tr>
          {FACILITY_TYPES.map((type) => {
            const cells = selected.map((item) => {
              const state = facilitiesById[item.id];
              return { item, state, place: state?.status === "done" ? state.items.find((facility) => facility.key === type.key)?.place : null };
            });
            const distances = cells.map((cell) => cell.place?.distance).filter((distance) => typeof distance === "number");
            const best = cells.length >= 2 && distances.length >= 2 && new Set(distances).size > 1 ? Math.min(...distances) : null;
            return (
              <tr key={type.key}>
                <th scope="row">{type.label}</th>
                {cells.map(({ item, state, place }) => {
                  const isBest = best !== null && place?.distance === best;
                  return (
                    <td key={item.id} className={`map-compare-facility${isBest ? " best" : ""}`}>
                      {journey && !state ? <span className="muted">미확인</span>
                          : !state || state.status === "loading" ? <SkeletonText />
                        : state.status === "error" ? <span className="muted">-</span>
                        : !place ? <span className="muted">{noPlaceText}</span>
                        : (
                          <>
                            <small>{place.name}</small>
                            <span>{formatDistance(place.distance)}{isBest && <em data-award="최단">최단</em>}</span>
                            <span className="map-compare-travel"><MdDirectionsWalk aria-label="도보" />{place.walk}분 <MdDirectionsCar aria-label="차량" />{place.drive}분</span>
                          </>
                        )}
                    </td>
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/**
 * 이사 여정 "집 비교하기"에서 매물을 가져오러 왔을 때 보여 주는 상단 바.
 * journeyImport: { regionLabel, slots } · slots = 집 비교에 더 담을 수 있는 매물 수
 */
function JourneyImportBar({ journeyImport, selected, facilitiesById, onImport, onCancel }) {
  const { regionLabel, slots } = journeyImport;
  const checking = selected.some((item) => facilitiesById[item.id]?.status === "loading");
  const tooMany = selected.length > slots;
  const disabled = !selected.length || tooMany || checking;
  const hint = slots <= 0 ? "집 비교에는 최대 3곳까지 담을 수 있어요. 집 비교에서 매물을 먼저 빼 주세요."
    : tooMany ? `집 비교에는 ${slots}곳만 더 담을 수 있어요. 선택을 ${selected.length - slots}개 해제해 주세요.`
      : checking ? "선택한 매물의 가까운 지하철역을 확인하고 있어요."
        : selected.length ? `가격·관리비·면적과 가까운 지하철역 도보 시간을 함께 가져와요.`
          : `목록이나 지도에서 최대 ${slots}곳을 골라 주세요. 다른 동네는 이전 화면에서 선택할 수 있어요.`;
  return (
    <div className="map-search-journey-bar" role="region" aria-label="집 비교에 매물 담기">
      <div>
        <b>이사 여정 · {regionLabel} 집 비교에 담을 매물 고르기</b>
        <p role="status">{hint}</p>
      </div>
      <div className="map-search-journey-actions">
        <button type="button" className="ghost" onClick={onCancel}>{journeyImport.fromMaru ? "마루로 돌아가기" : "집 비교로 돌아가기"}</button>
        <button type="button" className="primary" disabled={disabled} onClick={() => onImport(selected.map((item) => listingToHome(item, facilitiesById[item.id]?.items)))}>
          {checking ? "역 정보 확인 중…" : `선택한 매물 ${selected.length}개 집 비교에 담기`}
        </button>
      </div>
    </div>
  );
}

const MAX_DEPOSIT_FILTER = 30000;
const MAX_RENT_FILTER = 100;

function getMaruLocation(query, search) {
  const area = cities.find(city => city.name === search?.city)?.areas.find(([name]) => name === search.neighborhood);
  if (!search) return null;
  const lat = search.latitude ?? area?.[1];
  const lng = search.longitude ?? area?.[2];
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  return { lat, lng, query, address: query, placeName: query, maruSearch: search };
}

function listingPriceText(item) {
  return item.lease === "전세" ? "전세 " + formatManwon(item.deposit)
    : "보증금 " + formatManwon(item.deposit) + " / 월세 " + item.rent + "만";
}

// Keep departing cards in their old slots until their exit animation ends.
function MapComparisonCards({ selected, showListing, toggleListing, openCompare }) {
  const anchor = useRef(null);
  const previousCount = useRef(0);
  useEffect(() => {
    if (selected.length > previousCount.current) {
      const map = anchor.current?.parentElement;
      if (map && map.getBoundingClientRect().bottom > window.innerHeight) {
        map.scrollIntoView({ block: "end", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
      }
    }
    previousCount.current = selected.length;
  }, [selected.length]);

  const [layout, setLayout] = useState({ items: [], cards: [] });
  if (layout.items !== selected) {
    const remaining = layout.cards.filter(card => !selected.some(item => item.id === card.item.id));
    const cards = selected.map((item, index) => ({ item, index, count: selected.length }));
    setLayout({ items: selected, cards: [...cards, ...remaining.map(card => ({ ...card, leaving: true }))] });
  }

  const finishExit = id => setLayout(current => ({
    ...current,
    cards: current.cards.filter(card => card.item.id !== id || !card.leaving),
  }));

  if (!layout.cards.length) return null;
  return (
    <div ref={anchor} className="map-picks" role="group" aria-label="매물 비교" aria-live="polite">
      {layout.cards.map(({ item, index, count, leaving }) => (
        <div key={item.id} className="map-pick" inert={!!leaving}
          style={{ "--offset": index - (count - 1) / 2, "--count": count }}
          onAnimationEnd={event => {
            if (event.animationName === "map-pick-drop") finishExit(item.id);
          }}>
          <button type="button" className="map-pick-info" onClick={() => showListing(item)} title={item.title}>
            <span>매물 {index + 1}</span>
            <b>{item.title}</b>
            <small title={listingPriceText(item)}>{item.lease === "전세" ? listingPriceText(item) : ("월세 " + item.rent + "만 · 보증금 " + formatManwon(item.deposit))}</small>
          </button>
          <button type="button" className="map-pick-remove" onClick={() => toggleListing(item)}
            aria-label={item.title + " 선택 해제"}><FiX aria-hidden="true" /></button>
        </div>
      ))}
      {selected.length >= 2 && <button type="button" className="map-pick-compare" onClick={openCompare}>
        {selected.length}개 매물 비교하기
      </button>}
    </div>
  );
}

function PropertyMapSearchPage({ initialSearchRegion = "", initialCompareRegions = [], initialListingSearch, journeyImport = null, onImportToJourney, onCancelJourneyImport, journeyRanked = false, initialChosenIds = [] }) {
  const fixedRegion = journeyImport?.region;
  const [searchText, setSearchText] = useState("");
  const [query, setQuery] = useState(fixedRegion || DEFAULT_QUERY);
  // 지도에 키워드 검색을 맡길 검색어. 지도 클릭으로 위치를 정하면 비워 둡니다.
  const [mapQuery, setMapQuery] = useState(fixedRegion ? "" : DEFAULT_QUERY);
  const [location, setLocation] = useState(null);
  const [status, setStatus] = useState("loading");
  const [mapError, setMapError] = useState("");
  const [selected, setSelected] = useState([]);
  const initialRankedSelection = useRef(journeyRanked ? initialChosenIds : []);
  const [activeId, setActiveId] = useState(null);
  const [focusRequest, setFocusRequest] = useState(null);
  const [notice, setNotice] = useState("");
  const [facilitiesById, setFacilitiesById] = useState({});
  const [selectedLifestyleKeys, setSelectedLifestyleKeys] = useState([]);
  const requestedFacilitiesRef = useRef(new Set());
  const noticeTimerRef = useRef(null);
  const compareRef = useRef(null);
  const panelRef = useRef(null);
  const resultsTabRef = useRef(null);
  const [compareNotice, setCompareNotice] = useState("");
  const handledSearchRegionRef = useRef("");
  const [autoComparePending, setAutoComparePending] = useState(false);
  const [listings, setListings] = useState([]);
  const [rentalState, setRentalState] = useState({ status: "sample" });
  const [filters, setFilters] = useState({ radius: 1000, lease: "전체", roomType: "전체", maxDeposit: 30000, maxRent: 100 });
  const [appliedFilters, setAppliedFilters] = useState(filters);
  const hasUnappliedFilters = Object.keys(filters).some((key) => filters[key] !== appliedFilters[key]);
  const [showMoreFilters, setShowMoreFilters] = useState(true);
  const [panelView, setPanelView] = useState(fixedRegion || initialSearchRegion ? "results" : "filters");

  useEffect(() => () => window.clearTimeout(noticeTimerRef.current), []);

  useEffect(() => {
    if (!location) {
      setListings([]);
      setRentalState({ status: "sample" });
      return undefined;
    }
    if (location.maruSearch) {
      const controller = new AbortController();
      const search = location.maruSearch;
      setListings([]);
      setRentalState({ status: "loading" });
      loadMaruListingResults(location, search, controller.signal).then(result => {
        if (controller.signal.aborted) return;
        const results = distinctTitles(result.listings);
        setListings(results);
        setRentalState(result);
        if (initialRankedSelection.current.length) {
          const byId = new Map(results.map(item => [item.id, item]));
          setSelected(initialRankedSelection.current.map(id => byId.get(id)).filter(Boolean));
          initialRankedSelection.current = [];
        }
      }).catch(() => {
        if (!controller.signal.aborted) setRentalState({ status: "error" });
      });
      return () => controller.abort();
    }
    setRentalState({ status: "sample" });
    let cancelled = false;
    setListings([]);
    setStatus("listings");
    loadListings({ ...location, query: location.query || query }).then((items) => {
      // 이름이 같은 매물은 월세·면적 등으로 구분해 목록·선택·집 비교에서 헷갈리지 않게 한다.
      if (cancelled) return;
      setListings(distinctTitles(items));
      setStatus("done");
    }).catch(() => {
      if (!cancelled) setStatus("failed");
    });
    return () => { cancelled = true; };
  }, [location, query]);

  // 지도 좌측 상단 "현재 내 주변" 버튼. 위치 권한이 이미 허용된 경우에만 처음부터 내 동네를 보여 줍니다.
  const [myLocation, setMyLocation] = useState({ status: "idle" });
  const [permissionDialog, setPermissionDialog] = useState(null); // "ask" | "denied" | null
  const permissionDialogRef = useRef(null);
  const onLocatedRef = useRef(null);

  const locateMe = useCallback((onLocated, onFailed) => {
    if (!navigator.geolocation) {
      setMyLocation({ status: "error", message: "위치 확인을 지원하지 않는 브라우저예요" });
      return;
    }
    setMyLocation({ status: "loading" });
    navigator.geolocation.getCurrentPosition(
      async ({ coords }) => {
        const { latitude: lat, longitude: lng } = coords;
        let label = null;
        try {
          label = await findRegionLabel(await loadKakaoMaps(), lat, lng);
        } catch {
          label = null;
        }
        const found = { status: "done", lat, lng, label };
        setMyLocation(found);
        onLocated?.(found);
      },
      (error) => {
        setMyLocation({ status: "error", message: error.code === error.PERMISSION_DENIED ? "위치 권한이 꺼져 있어요" : "내 위치를 찾지 못했어요" });
        onFailed?.(error);
      },
      { timeout: 10000, maximumAge: 60 * 1000 },
    );
  }, []);

  useEffect(() => {
    if (fixedRegion || journeyRanked) return;
    getLocationPermission().then((state) => {
      if (state === "granted") locateMe();
    });
  }, [fixedRegion, journeyRanked, locateMe]);

  useEffect(() => {
    const dialog = permissionDialogRef.current;
    if (!dialog) return;
    if (permissionDialog && !dialog.open) dialog.showModal();
    if (!permissionDialog && dialog.open) dialog.close();
  }, [permissionDialog]);

  useEffect(() => {
    if (fixedRegion) return;
    const regions = [...new Set(initialCompareRegions.map((region) => region.trim()).filter(Boolean))].slice(0, MAX_COMPARE);
    if (regions.length < 2) return;
    let cancelled = false;
    const locations = regions.map(fallbackForQuery);
    if (locations.some(location => !location)) {
      setCompareNotice("자동 비교에 필요한 위치를 확인하지 못했어요. 각 지역을 검색하고 매물을 한 곳씩 선택해 주세요.");
      return;
    }
    setCompareNotice("");
    setSearchText(regions[0]);
    setQuery(regions[0]);
    setMapQuery(regions[0]);
    setLocation(locations[0]);
    setStatus("done");
    Promise.all(locations.map(location => loadListings(location)))
      .then((results) => {
        if (cancelled) return;
        const listingsToCompare = results.map((items) => Array.isArray(items) ? items[0] : null).filter(Boolean);
        setSelected(listingsToCompare);
        setActiveId(listingsToCompare[0]?.id ?? null);
        setAutoComparePending(listingsToCompare.length >= 2);
      })
      .catch(() => {
        if (!cancelled) showNotice("자동 비교 매물을 불러오지 못했어요.");
      });
    return () => { cancelled = true; };
  }, [initialCompareRegions, fixedRegion]);

  useEffect(() => {
    const region = (fixedRegion || initialSearchRegion).trim() || (initialListingSearch
      ? [initialListingSearch.city, initialListingSearch.neighborhood].filter(Boolean).join(" ") : "");
    const searchKey = JSON.stringify([region, initialListingSearch]);
    if (!region || handledSearchRegionRef.current === searchKey) return;

    handledSearchRegionRef.current = searchKey;
    // 홈 추천 카드, 관심 지역, 마루 추천처럼 지역이 정해진 채 들어와도 최근 본 지역에 남깁니다.
    const neighborhood = initialListingSearch?.neighborhood;
    const recordedByMaru = neighborhood && loadRecentRegions().some((item) => item.name === neighborhood);
    recordRecentRegion(recordedByMaru ? neighborhood : region, initialListingSearch ? "maru" : undefined);
    const maruLocation = getMaruLocation(region, initialListingSearch);
    setSearchText(region);
    setQuery(region);
    setMapQuery(maruLocation ? "" : region);
    const nextLocation = maruLocation ?? (mapError ? fallbackForQuery(region) : null);
    setLocation(nextLocation);
    setFocusRequest(maruLocation ? { listing: maruLocation } : null);
    if (maruLocation) {
      const defaults = { radius: null, lease: "전체", roomType: "전체", maxDeposit: MAX_DEPOSIT_FILTER, maxRent: MAX_RENT_FILTER };
      setFilters(defaults);
      setAppliedFilters(defaults);
      setPanelView("results");
    }
    setSelected([]);
    setActiveId(null);
    setStatus(nextLocation ? "done" : mapError ? "failed" : "loading");
  }, [fixedRegion, initialSearchRegion, initialListingSearch, mapError]);

  useEffect(() => {
    if (!autoComparePending || selected.length < 2) return;
    const timer = window.setTimeout(() => {
      compareRef.current?.showModal();
      setAutoComparePending(false);
    }, 150);
    return () => window.clearTimeout(timer);
  }, [autoComparePending, selected]);

  // 선택한 매물마다 주변 주요시설을 한 번만 검색해서 저장해 둡니다.
  const loadFacilities = useCallback((listing, facilityTypes) => {
    const requestKey = `${listing.id}:${facilityTypes.map((type) => type.key).join(",")}`;
    requestedFacilitiesRef.current.add(requestKey);
    if (!hasCoordinates(listing)) {
      setFacilitiesById(current => ({ ...current, [listing.id]: { status: "error", message: "실거래 위치가 미확인되어 주변 시설을 조회할 수 없어요." } }));
      return;
    }
    setFacilitiesById((current) => ({ ...current, [listing.id]: { status: "loading" } }));
    fetchNearbyFacilities(listing, facilityTypes)
      .then((items) => setFacilitiesById((current) => ({ ...current, [listing.id]: { status: "done", items } })))
      .catch((error) => {
        requestedFacilitiesRef.current.delete(requestKey);
        setFacilitiesById((current) => ({ ...current, [listing.id]: { status: "error", message: error.message || "주변 시설을 불러오지 못했어요." } }));
      });
  }, []);

  const visibleFacilityTypes = useMemo(
    () => [...FACILITY_TYPES, ...LIFESTYLE_FACILITY_TYPES.filter((type) => selectedLifestyleKeys.includes(type.key))],
    [selectedLifestyleKeys],
  );

  const activeListing = (journeyRanked ? listings : selected).find(item => item.id === activeId) ?? null;
  useEffect(() => {
    const visibleHomes = journeyRanked && activeListing && !selected.some(item => item.id === activeId)
      ? [...selected, activeListing] : selected;
    visibleHomes.forEach((listing) => {
      const requestKey = `${listing.id}:${visibleFacilityTypes.map((type) => type.key).join(",")}`;
      if (!requestedFacilitiesRef.current.has(requestKey) && facilitiesById[listing.id]?.status !== "error") loadFacilities(listing, visibleFacilityTypes);
    });
  }, [activeId, activeListing, journeyRanked, selected, facilitiesById, loadFacilities, visibleFacilityTypes]);

  const maruSearch = location?.maruSearch;
  const hasJeonse = listings.some(item => item.lease === "전세" || item.rent === 0);
  const selectedIds = useMemo(() => selected.map((item) => item.id), [selected]);
  const matchesFilters = useCallback((item, appliedFilters, location) => {
    const lease = item.lease ?? (item.rent === 0 ? "전세" : "월세");
    const roomType = item.roomType ?? item.estimatedRoomType;
    const matchesOfficetel = appliedFilters.roomType === "오피스텔" && item.buildingType === "오피스텔";
    return (appliedFilters.lease === "전체" || lease === appliedFilters.lease)
      && (appliedFilters.roomType === "전체" || roomType === appliedFilters.roomType || matchesOfficetel
        || (appliedFilters.roomType === "원룸·투룸" && ["원룸", "투룸"].includes(roomType)))
      // 슬라이더를 끝까지 두면(보증금 3억·월세 100만) 상한 없음으로 본다. 마루 예산이 이보다 큰 매물도 숨기지 않기 위함.
      && (appliedFilters.maxDeposit >= MAX_DEPOSIT_FILTER || item.deposit <= appliedFilters.maxDeposit)
      && (appliedFilters.maxRent >= MAX_RENT_FILTER || item.rent <= appliedFilters.maxRent)
      && (!location || appliedFilters.radius == null || (hasCoordinates(item) && distanceMeters(location, item) <= appliedFilters.radius));
  }, []);
  // 카드 선택과 시설 로딩으로 지도의 검색 범위가 초기화되지 않도록 유지한다.
  const visibleListings = useMemo(
    () => journeyRanked ? listings : listings.filter(item => matchesFilters(item, appliedFilters, location)),
    [journeyRanked, listings, appliedFilters, location, matchesFilters],
  );
  const boundsListings = useMemo(() => visibleListings.filter(hasCoordinates), [visibleListings]);
  const pins = useMemo(() => [...visibleListings, ...selected.filter((item) => !visibleListings.some((listing) => listing.id === item.id))].filter(hasCoordinates), [visibleListings, selected]);
  const activeAdded = activeListing != null && selectedIds.includes(activeListing.id);
  const selectedAreas = selected.map(item => listingRegion(item.buildingAddress || item.location));
  const firstArea = selectedAreas[0];
  const sameArea = firstArea && selectedAreas.every(area => area?.city === firstArea.city && area.name === firstArea.name);
  const activeFacilities = activeListing && facilitiesById[activeListing.id]?.status === "done"
    ? facilitiesById[activeListing.id].items.filter((facility) => visibleFacilityTypes.some((type) => type.key === facility.key))
    : null;
  const cheapest = selected.length >= 2 && selected.every(item => monthlyCost(item) != null)
    ? selected.reduce((best, item) => monthlyCost(item) < monthlyCost(best) ? item : best) : null;

  const showNotice = (message) => {
    setNotice(message);
    window.clearTimeout(noticeTimerRef.current);
    noticeTimerRef.current = window.setTimeout(() => setNotice(""), 2600);
  };

  const runSearch = (text) => {
    const trimmed = text.trim();
    if (fixedRegion || !trimmed || (maruSearch && trimmed === query)) return;
    if (trimmed === query && mapQuery === trimmed) {
      changePanelView("results");
      return;
    }
    setCompareNotice("");
    setFocusRequest(null);
    recordRecentRegion(trimmed, "search");
    setSearchText(trimmed);
    changePanelView("results");
    if (mapError) {
      setQuery(trimmed);
      const fallback = fallbackForQuery(trimmed);
      setLocation(fallback);
      setStatus(fallback ? "done" : "failed");
      return;
    }
    setLocation(null);
    setQuery(trimmed);
    setMapQuery(trimmed);
    setStatus("loading");
  };

  // 지도를 클릭한 곳의 동네를 검색한 것처럼 처리합니다.
  const handleMapClick = (result) => {
    if (fixedRegion) return;
    if (!result) {
      showNotice("이 위치의 지역 정보를 찾지 못했어요. 다른 곳을 눌러 보세요.");
      return;
    }
    recordRecentRegion(result.placeName, "search");
    setSearchText(result.placeName);
    setQuery(result.placeName);
    setMapQuery("");
    setLocation({ ...result, query: result.placeName });
    setStatus("done");
  };

  const moveToFound = (found) => {
    if (!found.label) {
      showNotice("내 위치의 지역 이름을 찾지 못했어요.");
      return;
    }
    handleMapClick({ lat: found.lat, lng: found.lng, address: found.label, placeName: found.label });
  };
  onLocatedRef.current = moveToFound;

  // 실제 위치 요청이 실패했을 때만 안내합니다. 사이트 권한이 허용이어도 OS 위치 서비스가 꺼져 있으면 거부로 실패합니다.
  const handleLocateError = (error) => {
    if (error.code === error.PERMISSION_DENIED) setPermissionDialog("denied");
    else showNotice(error.code === error.TIMEOUT ? "위치 확인 시간이 초과됐어요. 잠시 후 다시 시도해 주세요." : "내 위치를 찾지 못했어요. 지역을 직접 검색해 주세요.");
  };

  // 아직 한 번도 묻지 않았으면 안내 후 요청하고, 그 외에는 권한 조회값과 상관없이 실제로 요청해 봅니다.
  const goToMyLocation = async () => {
    if (!navigator.geolocation) {
      showNotice("이 브라우저는 위치 확인을 지원하지 않아요.");
      return;
    }
    const state = await getLocationPermission();
    if (state === "prompt") {
      setPermissionDialog("ask");
      return;
    }
    locateMe((found) => onLocatedRef.current(found), handleLocateError);
  };

  const allowLocation = () => {
    setPermissionDialog(null);
    // 브라우저 기본 권한 창이 뜨고, 허용하면 그 위치로 지도를 옮깁니다.
    locateMe((found) => onLocatedRef.current(found), handleLocateError);
  };

  const retryLocation = () => {
    setPermissionDialog(null);
    goToMyLocation();
  };

  const handleLocate = (result) => {
    const expected = fixedRegion && listingRegion(fixedRegion);
    if (!result || (expected && listingRegion(result.address)?.city !== expected.city)) {
      setLocation(null);
      setStatus("failed");
      return;
    }
    setLocation({ ...result, query });
    setStatus("done");
  };

  const handleMapError = (message) => {
    setMapError(message);
    if (location?.maruSearch) return;
    const fallback = fallbackForQuery(query);
    setLocation(fallback);
    setStatus(fallback ? "done" : "failed");
    changePanelView("results");
  };

  const toggleListing = (listing) => {
    if (selectedIds.includes(listing.id)) {
      const rest = selected.filter((item) => item.id !== listing.id);
      setSelected(rest);
      if (activeId === listing.id) setActiveId(rest.length ? rest[rest.length - 1].id : null);
      return;
    }
    if (selected.length >= MAX_COMPARE) {
      showNotice(`최대 ${MAX_COMPARE}개까지 비교할 수 있어요. 선택한 매물을 먼저 해제해 주세요.`);
      return;
    }
    const city = listingRegion(listing.buildingAddress || listing.location)?.city;
    const expected = fixedRegion && listingRegion(fixedRegion);
    if (expected && city && city !== expected.city) {
      showNotice("이사계획과 다른 지역의 매물은 담을 수 없어요.");
      return;
    }
    // 검색하지 않고 처음 보이는 지역에서 바로 매물을 골라도 둘러본 지역으로 남깁니다.
    if (!initialListingSearch) recordRecentRegion(query);
    setSelected([...selected, listing]);
    setActiveId(listing.id);
    changePanelView("selected");
    if (hasCoordinates(listing)) setFocusRequest({ listing, gentle: true });
  };

  const showListing = (listing) => {
    setActiveId(listing.id);
    if (!journeyRanked) changePanelView("selected");
    if (hasCoordinates(listing)) setFocusRequest({ listing });
  };

  const toggleJourneySelection = () => {
    if (!activeListing) return;
    setSelected(current => {
      if (current.some(item => item.id === activeListing.id)) {
        return current.filter(item => item.id !== activeListing.id);
      }
      return current.length < MAX_COMPARE ? [...current, activeListing] : current;
    });
  };

  const importJourneySelection = () => onImportToJourney(selected.map(item => {
    const nearby = facilitiesById[item.id]?.items;
    const home = listingToHome(item, nearby);
    const sample = home.sourceKind === "SAMPLE";
    return { ...home,
      floor: item.floor ?? null, builtYear: item.builtYear ?? null, options: item.options ?? [],
      walkMinutes: item.walkMinutes ?? null, score: item.score ?? null, nearbyFacilities: nearby ?? null,
      ...(sample && { lifestyleRank: item.rankedBy === "lifestyle" ? item.maruRank : null,
        lifestyleEvidence: (item.lifestyleReasons ?? []).map(reason => ({ ...reason, includedInScore: true })) }),
    };
  }));

  const clearSelection = () => {
    setSelected([]);
    setActiveId(null);
  };

  const toggleLifestyleFacility = (key) => {
    setSelectedLifestyleKeys((current) => current.includes(key)
      ? current.filter((item) => item !== key)
      : [...current, key]);
  };

  useEffect(() => {
    if (selected.length < 2) compareRef.current?.close();
  }, [selected.length]);

  const openCompare = () => {
    if (selected.length >= 2) {
      recordRegionComparison(selected);
    }
    compareRef.current?.showModal();
  };

  const changePanelView = (view) => {
    setPanelView(view);
    panelRef.current?.scrollTo({ top: 0 });
  };
  const areaLabel = listings[0]?.location ?? query;
  const updateFilter = (key, value) => {
    setFilters((current) => ({ ...current, [key]: value }));
    if (panelView !== "filters") changePanelView("filters");
  };
  const applyFilters = () => {
    setAppliedFilters({ ...filters });
    changePanelView("results");
    resultsTabRef.current?.focus({ preventScroll: true });
    if (maruSearch) {
      const eligible = selected.filter(item => matchesFilters(item, filters, location));
      setSelected(eligible);
      if (!eligible.some(item => item.id === activeId)) {
        setActiveId(null);
        setFocusRequest(null);
      }
    }
  };
  const resetFilters = () => {
    const defaults = { radius: maruSearch ? null : 1000, lease: "전체", roomType: "전체", maxDeposit: 30000, maxRent: 100 };
    setFilters(defaults);
    setAppliedFilters(defaults);
  };

  const listingDetail = !journeyRanked && activeListing && (
    <section id="selected-listing-detail" aria-label={`${activeListing.title} 상세 정보`}>
        <div className="map-panel-detail">
          <div role="img" aria-label="등록된 매물 사진 없음" style={{ minHeight: 110, display: "grid", placeItems: "center", marginBottom: 14, borderRadius: 10, background: "#f6f5f1", color: "#71706d", fontSize: 13 }}>
            등록된 매물 사진이 없어요
          </div>
          <p className="map-sample-label">{isRealRental(activeListing) ? rentalSourceLabel(activeListing) + " · 현재 입주 가능 여부 미확인" : "예시 매물 · 실제 거래 정보가 아니에요"}</p>
          <p className="map-panel-address">{activeListing.title + " · "}{activeListing.buildingAddress ?? activeListing.location}</p>
          <p style={{ margin: "12px 0", color: "#2a2926", fontSize: 17, fontWeight: 700 }}>{listingPriceText(activeListing)}</p>
          <b style={{ display: "block", marginBottom: 8, fontSize: 13 }}>매물 정보</b>
          <dl>
            <div><dt>관리비</dt><dd>{formatKnown(activeListing.maintenance, value => `${value}만`)}</dd></div>
            <div><dt>면적</dt><dd>{formatKnown(activeListing.area, value => `${value}㎡`)}</dd></div>
            <div><dt>구조</dt><dd>{roomDescription(activeListing)}</dd></div>
            <div><dt>층수</dt><dd>{formatKnown(activeListing.floor, value => `${value}층`)}</dd></div>
            <div><dt>준공</dt><dd>{formatKnown(activeListing.builtYear, value => `${value}년`)}</dd></div>
            <div><dt>생활환경 점수</dt><dd>{formatKnown(activeListing.lifestyleScore ?? activeListing.score, value => `${value}점`)}</dd></div>
          </dl>
          <div className="map-search-info-tags">{activeListing.options.map((option) => <span key={option}>{option}</span>)}</div>
        </div>
        {maruSearch && isRealRental(activeListing) && (
          <MaruSampleReviews key={activeListing.id} listingId={activeListing.id} preferences={maruSearch.reviewPreferences
            ?? maruSearch.preferences?.map(preference => preference.label)} />
        )}
        <b style={{ display: "block", padding: "12px 12px 4px", fontSize: 13 }}>주변 시설</b>
        <FacilityList state={facilitiesById[activeListing.id]} facilityTypes={visibleFacilityTypes} onRetry={mapError ? null : () => loadFacilities(activeListing, visibleFacilityTypes)} />
    </section>
  );

  return (
    <section className={journeyRanked ? "map-search-page journey-ranked-map" : "map-search-page"}>
      <style>{`
        @media (min-width: 981px) {
          .map-search-page .map-search-layout { grid-template-columns: minmax(350px, 32%) minmax(0, 1fr); }
        }
      `}</style>

      {journeyRanked && <style>{`
        .journey-ranked-map .map-search-layout .map-search-panel { display: block; overflow: auto; }
        .journey-ranked-map .map-search-layout .journey-ranked-list { overflow: visible; }
        .journey-ranked-map .journey-ranked-list .map-search-selected-remove { width: auto; min-height: 32px; padding: 4px 8px; white-space: nowrap; }
        @media (min-width: 801px) {
          .journey-stage .map-search-page.journey-ranked-map .map-search-layout {
            grid-template-columns: minmax(0, 2fr) minmax(0, 3fr);
          }
        }
      `}</style>}
      {journeyRanked ? <h2>이 동네 추천 매물 보기</h2> : <>
      <PageHeader title="매물 검색" description={fixedRegion ? `${fixedRegion} 주변에서 집 비교에 담을 매물을 골라 주세요.` : "지역과 매물을 지도에서 찾고 최대 3개까지 비교할 수 있어요."}>
        {!fixedRegion && <div className="map-search-steps"><span><i>1</i> 주소 검색</span><span><i>2</i> 목록이나 지도에서 선택</span><span><i>3</i> 최대 3개 비교</span></div>}
      </PageHeader>
      {!fixedRegion && <form className="map-search-form" onSubmit={(event) => { event.preventDefault(); runSearch(searchText); }}>
          <FiSearch aria-hidden="true" />
          <input value={searchText} onChange={(event) => setSearchText(event.target.value)} aria-label="지역 검색" placeholder="예) 서울 종로구, 성수역, 한남동" />
          <button type="submit">검색</button>
      </form>}
      {compareNotice && <p className="map-search-warning" role="status">{compareNotice}</p>}
      {journeyImport && <JourneyImportBar journeyImport={journeyImport} selected={selected} facilitiesById={facilitiesById}
        onImport={onImportToJourney} onCancel={onCancelJourneyImport} />}

      <div className="map-search-chips" aria-label="빠른 필터">
        <span>필터</span>
        <button type="button" aria-pressed={filters.roomType === "원룸·투룸"} onClick={() => updateFilter("roomType", filters.roomType === "원룸·투룸" ? "전체" : "원룸·투룸")} className={filters.roomType === "원룸·투룸" ? "active" : ""}>원룸·투룸</button>
        <button type="button" aria-pressed={filters.lease === "전세"} onClick={() => updateFilter("lease", filters.lease === "전세" ? "전체" : "전세")} className={filters.lease === "전세" ? "active" : ""}>전세</button>
        <button type="button" aria-pressed={filters.lease === "월세"} onClick={() => updateFilter("lease", filters.lease === "월세" ? "전체" : "월세")} className={filters.lease === "월세" ? "active" : ""}>월세</button>
        <button type="button" onClick={() => setShowMoreFilters((value) => !value)} aria-expanded={showMoreFilters}>{showMoreFilters ? "세권 접기" : "세권 보기"}</button>
      </div>
      <p className="map-search-status map-filter-feedback" role="status" aria-live="polite">
        {hasUnappliedFilters ? "변경한 검색 조건은 아직 적용되지 않았어요. 왼쪽의 ‘변경한 조건 적용하기’를 눌러 주세요." : "현재 검색 조건이 지도에 적용되어 있어요."}
      </p>
      {showMoreFilters && <div className="map-search-extra-filters" aria-label="생활권 시설 선택">
        {LIFESTYLE_FACILITY_TYPES.map((type) => {
          const Icon = facilityIcons[type.key];
          return (
            <button type="button" key={type.key} className={selectedLifestyleKeys.includes(type.key) ? "active" : ""} aria-pressed={selectedLifestyleKeys.includes(type.key)} onClick={() => toggleLifestyleFacility(type.key)}>
              <Icon aria-hidden="true" />{type.label}
            </button>
          );
        })}
      </div>}
      </>}

      <p className="map-sample-notice" role="status" aria-live="polite">
        {rentalState.status === "loading" ? <><strong>실거래 조회 중</strong><span>최근 계약 사례와 건물 주변의 실제 도보 경로를 확인하고 있어요.</span></>
          : rentalState.status === "real" ? <><strong className="rental-real-badge">최근 실거래 사례</strong><span>국토교통부에 신고된 과거 계약 사례이며 현재 입주 가능 여부와 관리비는 개별 확인이 필요해요.</span></>
          : <><strong>예시 매물</strong><span>{rentalState.status === "empty" ? "조건에 맞는 실거래 사례가 없어 예시 매물을 보여드려요."
            : rentalState.status === "error" || rentalState.status === "partial-empty" ? "실거래 조회를 완료하지 못해 예시 매물을 보여드려요."
              : rentalState.status === "unavailable" ? "실거래 조회에 필요한 지역 정보가 없어 예시 매물을 보여드려요."
                : "매물 가격과 정보는 서비스 이용을 위한 예시이며 실제 거래 정보가 아니에요."}</span></>}
      </p>
      <div className="map-search-layout">
        <aside className="map-search-panel" ref={panelRef}>
          {!journeyRanked && <div className="map-panel-switch" aria-label="왼쪽 패널 보기" style={{ gridTemplateColumns: "repeat(3, minmax(0, 1fr))" }}>
            <button type="button" className={panelView === "filters" ? "active" : ""} aria-pressed={panelView === "filters"} onClick={() => changePanelView("filters")}>검색 조건</button>
            <button type="button" ref={resultsTabRef} className={panelView === "results" ? "active" : ""} aria-pressed={panelView === "results"} onClick={() => changePanelView("results")}>검색 결과</button>
            <button type="button" className={panelView === "selected" ? "active" : ""} aria-pressed={panelView === "selected"} onClick={() => changePanelView("selected")}>선택 매물 <span>{selected.length}/{MAX_COMPARE}</span></button>
          </div>}
          {!journeyRanked && <div hidden={panelView !== "filters"}>
          <div className="map-filter-head"><h2>검색 조건</h2><button type="button" onClick={resetFilters}>초기화</button></div>
          <div className="map-filter-group"><b>기준 주소</b><div className="map-filter-address"><FiMapPin aria-hidden="true" /><span>{location?.address ?? areaLabel}</span>{!fixedRegion && <button type="button" onClick={() => document.querySelector('.map-search-form input')?.focus()}>변경</button>}</div></div>
          <div className="map-filter-group"><b>검색 반경</b><div className="map-filter-options">{(maruSearch ? [null, 500, 1000, 3000] : [500, 1000, 3000]).map((radius) => <button type="button" key={radius ?? "all"} aria-pressed={filters.radius === radius} className={filters.radius === radius ? "active" : ""} onClick={() => updateFilter("radius", radius)}>{radius == null ? "동네 전체" : radius < 1000 ? `${radius}m` : `${radius / 1000}km`}</button>)}</div></div>
          <div className="map-filter-group"><b>거래 유형</b><div className="map-filter-options">{["전체", "월세", "전세"].map((lease) => <button type="button" key={lease} aria-pressed={filters.lease === lease} className={filters.lease === lease ? "active" : ""} onClick={() => updateFilter("lease", lease)}>{lease}</button>)}</div></div>
          <div className="map-filter-group"><b>매물 유형</b><div className="map-filter-options">{["전체", "원룸", "1.5룸", "투룸", "오피스텔"].map((roomType) => <button type="button" key={roomType} aria-pressed={filters.roomType === roomType} className={filters.roomType === roomType ? "active" : ""} onClick={() => updateFilter("roomType", roomType)}>{roomType}</button>)}</div></div>
          <div className="map-filter-group"><label htmlFor="map-filter-deposit">보증금 <span>최대 {formatManwon(filters.maxDeposit)}</span></label><input id="map-filter-deposit" type="range" min="0" max="30000" step="500" value={filters.maxDeposit} onChange={(event) => updateFilter("maxDeposit", Number(event.target.value))} /></div>
          <div className="map-filter-group"><label htmlFor="map-filter-rent">월세 <span>최대 {filters.maxRent}만</span></label><input id="map-filter-rent" type="range" min="0" max="100" step="5" value={filters.maxRent} onChange={(event) => updateFilter("maxRent", Number(event.target.value))} /></div>
          <button type="button" className="map-filter-submit" onClick={applyFilters}>{hasUnappliedFilters ? "변경한 조건 적용하기" : "이 조건으로 검색"}</button>
          </div>}
          <div className={journeyRanked ? "journey-ranked-list" : undefined} hidden={!journeyRanked && panelView !== "results"}>
          {journeyRanked && <h3>마루 추천</h3>}
          {["loading", "listings"].includes(status) || (journeyRanked && rentalState.status === "loading") ? <Skeleton variant="listing" count={4} showLabel
            label={status === "done" ? "마루 조건에 맞는 매물을 불러오고 있어요…" : status === "loading" ? `'${query}' 위치를 찾는 중이에요…` : `'${query}' 주변 매물을 불러오고 있어요…`} />
          : <p className={`map-search-status ${status}`} role="status">
            {status === "failed" && <>'{query}' 주변 매물을 찾지 못했어요. {fixedRegion ? "이전 화면에서 동네를 다시 선택해 주세요." : "시·구를 포함한 지역명으로 다시 검색해 보세요."}</>}
            {status === "done" && <><b>{areaLabel}</b> {journeyRanked ? "" : "주변 검색 결과 "} {rentalState.status === "loading" ? <SkeletonText width="3em" /> : `${visibleListings.length}건`}</>}
          </p>}
          {mapError && <p className="map-search-warning">{mapError} {rentalState.status === "real" ? "실거래 사례 목록은 확인할 수 있어요." : "지도 위치를 확인하지 못했어요."}</p>}
          {maruSearch && status === "done" && listings.length > 0 && visibleListings.length === 0 && <p className="map-search-status">이 조건에 맞는 검색 결과가 없어요. 거래 유형이나 반경, 가격 조건을 조정해 보세요.</p>}

          {!maruSearch && status === "done" && !visibleListings.length && <div className="map-search-status">
            <p>{appliedFilters.lease === "전세" && !hasJeonse ? "현재 목록에는 전세 예시가 없어요. 마루에서 전세와 보증금 예산을 선택해 주세요."
              : !listings.length ? "이 지역에 표시할 예시 매물이 없어요." : "이 조건에 맞는 예시 매물이 없어요. 거래 유형이나 반경, 가격 조건을 조정해 보세요."}</p>
            {listings.length > 0 && <button type="button" onClick={resetFilters}>검색 조건 초기화</button>}
          </div>}

          {(maruSearch || (status === "done" && visibleListings.length > 0)) && <section
            className={maruSearch ? "rental-case-section" : undefined}
            aria-label={maruSearch ? "마루 조건에 맞는 매물 사례" : "검색된 예시 매물"}>
            {maruSearch && !journeyRanked && <div className="map-search-panel-head">
              <h2>{maruSearch.neighborhood} {rentalState.status === "real" ? "최근 실거래 사례" : rentalState.status === "loading" ? "실거래 조회" : "예시 매물"}</h2>
              <b>{[maruSearch.lease, maruSearch.building, maruSearch.room]
                .filter(value => value && value !== noPreference).join(" · ")}</b>
            </div>}
            {maruSearch && !journeyRanked && (rentalState.status === "loading" ? (status === "done" && <Skeleton variant="listing" count={4} showLabel label="국토부 계약 정보와 실제 시설 도보시간을 확인하는 중이에요." />)
              : rentalState.status === "real" ? <>
                <p>선택한 동네의 최근 계약 중 확인된 주택 조건에 맞는 사례예요. 가격은 계약 당시 금액이에요.</p>
                <p className="maru-listing-rank-note">{listings.some(item => item.maruRank != null)
                  ? "생활환경 순위 · 실제 카카오 도보경로와 희망 도보시간 기준으로 계산했어요. 같은 점수는 충족한 시설까지의 도보시간을 비교해요."
                  : "비교할 생활환경 데이터가 부족해 최근 계약 순으로 표시해요."}</p>
                {rentalState.partial && <p className="map-search-warning">일부 기간의 실거래 조회에 실패했어요. 확인된 사례를 보여드려요.</p>}
                {rentalState.excludedCriteria?.length > 0 && <p className="maru-listing-rank-note">비교 가능한 자료가 부족한 일부 생활선호는 점수에서 제외했어요.</p>}
              </> : <>
                <p>선택한 동네와 예산 범위로 만든 샘플이에요. 매물을 고르면 지도에서 예시 위치를 볼 수 있어요.</p>
                <p className="maru-listing-rank-note">{listings[0]?.rankedBy === "lifestyle"
                  ? "샘플 매물 기준 예시 순위 · 마루 분석에서 찾은 시설까지 추정한 도보시간을 사용해요."
                  : "예시 매물은 월 지출이 낮은 순으로 보여줘요."}</p>
              </>)}
            {!journeyRanked && maruSearch?.monthlyCostLimitWon != null && <p>
              {maruSearch.lease === "전세" ? "월 관리비" : "관리비 포함 월 지출"} 상한 {maruSearch.monthlyCostLimitWon.toLocaleString("ko-KR")}원
            </p>}
            {visibleListings.length ? <ul className="selected-facility-cards">{visibleListings.map(item => (
              <li key={item.id} className={journeyRanked ? "selected-facility-head" : undefined}>
                <button type="button" className="selected-facility-toggle"
                  aria-pressed={journeyRanked ? activeId === item.id : selectedIds.includes(item.id)}
                  onClick={() => journeyRanked ? showListing(item) : toggleListing(item)}>
                  <span>
                    <b>{item.maruRank != null && <i className="maru-listing-rank">{item.maruRank}위</i>}{item.title}
                      {journeyRanked && selectedIds.includes(item.id) && <small className="journey-ranked-added">비교에 담김</small>}</b>
                    {journeyRanked ? <>
                      <small>{listingPriceText(item)} · {item.buildingType || roomDescription(item)}</small>
                      <small>{item.lifestyleScore == null ? "생활환경 점수 미산정" : "생활환경 " + item.lifestyleScore + "점"}
                        {isRealRental(item) && " · " + rentalSourceLabel(item)}
                        {!hasCoordinates(item) && " · 위치 미확인"}
                      </small>
                    </> : <>
                    {isRealRental(item) && <small className="rental-case-date">{rentalSourceLabel(item)}{item.matchingTransactionCount > 1 ? ` · 같은 건물 조건 부합 ${item.matchingTransactionCount}건` : ""}</small>}
                    <small>{listingPriceText(item)} · 관리비 {formatKnown(item.maintenance, formatManwon)} · {formatKnown(item.area, value => `${value}㎡`)} · {formatKnown(item.floor, value => `${value}층`)}</small>
                    {isRealRental(item) && <small>{item.buildingType} · 방 구조 {roomDescription(item)}{!hasCoordinates(item) && " · 위치 미확인"}</small>}
                    {isRealRental(item) && item.housingStatus === "NEEDS_REVIEW" && <small>일부 주택조건 확인 필요</small>}
                    {item.lifestyleScore != null ? <small className="maru-listing-reasons">
                      생활환경 {item.lifestyleScore}점{item.lifestyleReasons.filter(reason => !isRealRental(item) || reason.includedInScore).map(reason =>
                        " · " + reason.label + " " + reason.minutes + "분" + (reason.minutes <= reason.target ? "" : "(목표 " + reason.target + "분)"))}
                    </small> : isRealRental(item) && <small>생활환경 점수 미산정</small>}
                    </>}
                  </span>
                </button>
                {journeyRanked && selectedIds.includes(item.id) && <button type="button" className="map-search-selected-remove"
                  aria-label={item.title + " 비교에서 빼기"} onClick={() => setSelected(current => current.filter(listing => listing.id !== item.id))}>
                  비교에서 빼기
                </button>}
              </li>
            ))}</ul> : rentalState.status !== "loading" && <p>이 조건에 맞는 검색 결과가 없어요. 예산이나 주택 조건을 조정해 보세요.</p>}
          </section>}
          </div>

          {!journeyRanked && <div hidden={panelView !== "selected"}>
          <div className="map-search-panel-head">
            <b>선택한 매물과 주변 시설</b>
            <span>{selected.length}/{MAX_COMPARE}</span>
          </div>

          {selected.length === 0 ? (
            <div className="map-search-guide">
              <FiMapPin aria-hidden="true" />
              <p>지도에서 가격이 적힌 핀을 눌러 매물을 선택하면<br />지하철역·대형마트·병원 같은 주요시설까지의<br />거리와 도보·차량 이동 시간을 보여드려요.</p>
            </div>
          ) : (
            <ul className="selected-facility-cards">
              {selected.map((item, index) => {
                const isOpen = item.id === activeId;
                const state = facilitiesById[item.id];
                const subway = state?.status === "done" ? state.items.find((facility) => facility.key === "subway") : null;
                return (
                  <li key={item.id} className={isOpen ? "open" : ""}>
                    <div className="selected-facility-head">
                      <button type="button" className="selected-facility-toggle" aria-expanded={isOpen} aria-controls={isOpen ? "selected-listing-detail" : undefined} onClick={() => (isOpen ? setActiveId(null) : showListing(item))}>
                        <i>{index + 1}</i>
                        <span>
                          <b>{item.title}</b>
                          <small>{listingPriceText(item)} · {roomDescription(item)}</small>
                          {isRealRental(item) && <small className="rental-case-date">{rentalSourceLabel(item)}</small>}
                          {!isOpen && (
                            <em>
                              {!state || state.status === "loading" ? <SkeletonText width="11em" label="주변 시설 불러오는 중" /> : state.status === "error" ? "주변 시설을 불러오지 못했어요" : subway?.place ? `${subway.place.name} ${formatDistance(subway.place.distance)} · 도보 ${subway.place.walk}분` : `지하철역 ${noPlaceText}`}
                            </em>
                          )}
                        </span>
                        <MdExpandMore className="selected-facility-chevron" aria-hidden="true" />
                      </button>
                      <button type="button" className="map-search-selected-remove" aria-label={`${item.title} 선택 해제`} onClick={() => toggleListing(item)}><FiX aria-hidden="true" /></button>
                    </div>
                    {isOpen && listingDetail}
                  </li>
                );
              })}
            </ul>
          )}

          {selected.length > 0 && <p className="facility-note">거리는 매물에서 시설까지의 직선거리이고, 도보·차량 시간은 이를 바탕으로 한 추정치예요.</p>}
          {!journeyImport && onImportToJourney && selected.length > 0 && (sameArea ?
            <button type="button" className="map-search-compare-link"
              disabled={selected.some(item => facilitiesById[item.id]?.status === "loading")}
              onClick={() => onImportToJourney(selected.map(item => listingToHome(item, facilitiesById[item.id]?.items)), firstArea)}>
              {firstArea.city} {firstArea.name} 이사계획에 {selected.length}곳 담기
            </button>
            : <p className="facility-note">이사계획에는 표시된 지역이 같은 매물끼리 담을 수 있어요. 주소와 선택 목록을 확인해 주세요.</p>)}
          {selected.length >= 2 && <button type="button" className="map-search-compare-link" onClick={openCompare}>{selected.length}개 매물 비교표 보기</button>}
          </div>}
        </aside>

        <div className="map-search-map">
          <PropertyPinMap
            facilities={activeFacilities}
            facilityOrigin={hasCoordinates(activeListing) ? activeListing : null}
            searchQuery={mapError ? "" : mapQuery}
            pins={pins}
            boundsListings={boundsListings}
            selectedIds={selectedIds}
            activeId={activeId}
            focusRequest={focusRequest}
            onLocate={handleLocate}
            onError={handleMapError}
            onPinClick={journeyRanked ? showListing : (listing) => toggleListing(listing)}
            onMapClick={journeyRanked || fixedRegion ? undefined : handleMapClick}
          />
          {!journeyRanked && !fixedRegion && <button
            type="button"
            className={`map-search-map-badge ${myLocation.status}`}
            onClick={goToMyLocation}
            disabled={myLocation.status === "loading"}
            aria-label={myLocation.status === "done" ? `현재 내 주변 ${myLocation.label ?? ""}로 이동` : myLocation.status === "loading" ? "내 위치 찾는 중" : "현재 내 주변으로 이동"}
          >
            <FiCrosshair aria-hidden="true" />
            {myLocation.status === "idle" && "현재 내 주변"}
            {myLocation.status === "loading" && "내 위치 찾는 중…"}
            {myLocation.status === "done" && <><small>현재 내 주변</small>{myLocation.label ?? "알 수 없음"}</>}
            {myLocation.status === "error" && <>현재 내 주변 <small>· {myLocation.message}</small></>}
          </button>}
          {!journeyRanked && <MapComparisonCards selected={selected} showListing={showListing}
            toggleListing={toggleListing} openCompare={openCompare} />}
          {!journeyRanked && selected.length > 0 && <div className="map-search-map-actions">
            <span>선택 {selected.length}/{MAX_COMPARE}</span>
            <button type="button" onClick={clearSelection} disabled={!selected.length}>모두 선택 해제</button>
          </div>}
          {notice && <p className="map-search-notice" role="status">{notice}</p>}

        </div>
      </div>

      {journeyRanked && journeyImport && <div className="map-search-journey-bar journey-ranked-actions" aria-label="집 비교에 담을 매물">
        <div className="journey-ranked-add">
          <span role="status">비교에 담긴 매물 <strong>{selected.length}/{MAX_COMPARE}</strong></span>
          <button type="button" disabled={!activeListing || (!activeAdded && selected.length >= MAX_COMPARE)}
            onClick={toggleJourneySelection}>
            {activeAdded ? "선택한 매물 비교에서 빼기" : "선택한 매물 비교에 담기"}
          </button>
          {selected.length > 0 && <button type="button" onClick={clearSelection}>모두 선택 해제</button>}
        </div>
        <button type="button" className="journey-primary" disabled={!selected.length} onClick={importJourneySelection}>
          선택한 매물 상세 비교로 이동
        </button>
      </div>}
      {!journeyRanked && <>
      <dialog
        ref={permissionDialogRef}
        className="location-permission-dialog"
        aria-labelledby="location-permission-title"
        onClose={() => setPermissionDialog(null)}
      >
        {permissionDialog === "denied" ? (
          <>
            <h2 id="location-permission-title">위치 정보를 가져올 수 없어요</h2>
            <p>아래 두 가지를 확인한 뒤 다시 시도해 주세요.</p>
            <ol style={{ margin: "0 0 4px", paddingLeft: 18, lineHeight: 1.6 }}>
              <li>브라우저 주소창 왼쪽 사이트 정보(자물쇠)에서 <b>위치</b>를 <b>허용</b></li>
              <li>Windows 설정의 개인 정보 및 보안에서 <b>위치 서비스</b> 켜기 (회사 PC는 관리자 정책으로 꺼져 있을 수 있어요)</li>
            </ol>
            <div className="location-permission-actions">
              <button type="button" className="ghost" onClick={() => setPermissionDialog(null)}>닫기</button>
              <button type="button" className="primary" onClick={retryLocation}>다시 시도</button>
            </div>
          </>
        ) : (
          <>
            <h2 id="location-permission-title">웹사이트에서 위치정보를 허용하시겠습니까?</h2>
            <p>현재 위치 주변의 매물을 지도에 보여 드리기 위해 위치 정보를 사용해요. 허용을 누르면 브라우저에서 한 번 더 확인해요.</p>
            <div className="location-permission-actions">
              <button type="button" className="ghost" onClick={() => setPermissionDialog(null)}>허용 안 함</button>
              <button type="button" className="primary" onClick={allowLocation}>허용</button>
            </div>
          </>
        )}
      </dialog>

      <dialog className="map-compare" ref={compareRef} aria-labelledby="map-compare-title">
        <div className="map-compare-head">
          <div>
            <h2 id="map-compare-title">매물 비교</h2>
            <p>{cheapest ? <>월 고정비가 가장 낮은 매물은 <b>{cheapest.title}</b>이에요.</> : "관리비 등 확인되지 않은 항목은 미확인으로 표시해요."}</p>
          </div>
          <button type="button" aria-label="비교표 닫기" onClick={() => compareRef.current.close()}><FiX /></button>
        </div>
        {selected.length >= 2 && <ListingComparisonTable selected={selected} facilitiesById={facilitiesById}
          showListing={item => { compareRef.current.close(); showListing(item); }} toggleListing={toggleListing} />}
      </dialog>
      </>}
    </section>
  );
}

export default PropertyMapSearchPage;
