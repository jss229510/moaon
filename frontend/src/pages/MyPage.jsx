// 내 정보 화면을 표시합니다.
import React, { useEffect, useRef, useState } from "react";
import {
  FaArrowRight,
  FaBell,
  FaCheck,
  FaExternalLinkAlt,
  FaLandmark,
  FaPen,
  FaPlus,
  FaSlidersH,
  FaTrashAlt,
  FaBookmark,
  FaCalendarCheck,
  FaChevronRight,
  FaCheckCircle,
  FaCalendarAlt,
  FaChartBar,
  FaChevronDown,
  FaClipboardList,
  FaCommentDots,
  FaFileAlt,
  FaFolderOpen,
  FaHeart,
  FaHome,
  FaMapMarkerAlt,
  FaTruckMoving,
  FaUserCircle,
} from "react-icons/fa";
import { journeyTasks } from "./MovingJourneyPage";
import maruImage from "../assets/maru-beaver.png";
import SavedPolicies from "../features/mypage/SavedPolicies";
import ContractsPage from "./ContractsPage";
import PageHeader from "../components/PageHeader";
import NotificationsPage from "./NotificationsPage";
import "../styles/my-condition-insights.css";
import FilterBar, { dealTypes, roomTypes } from "../features/mypage/FilterBar";
import DashboardOverview from "../features/mypage/DashboardOverview";
import TrendChart from "../components/TrendChart";
import MyEmptyState from "../features/mypage/MyEmptyState";
import ScheduleCalendarModal, { ScheduleGroups, scheduleEnd, sortSchedules, withSchedules } from "../features/mypage/ScheduleCalendarModal";
import { links } from "../links";
import { formatRegionShort, loadMoveConditions } from "../utils/conditionsStore";
import {
  loadFavoriteRegionNames,
  loadRecentRegions,
  loadRegionCompareHistory,
  removeRegionComparison,
  toggleFavoriteRegion,
} from "../utils/recentRegionsStore";
import {
  SKIPPED,
  buildConditionRows,
} from "../features/onboarding/conditionRows";
import { formatManwon } from "../features/onboarding/format";
import { loadUserState, saveUserState } from "../utils/userStateSync";
import { fetchMarketPrices, findMarketRegion, formatDeposit, formatPrice } from "../utils/marketPrices";
import { changePassword, clearMyData } from "../utils/authStore";
import { clearUserLocalData } from "../utils/userLocalData";
import "../styles/my-dashboard.css";
import "../styles/favorite-regions.css";
import "../styles/compare-history.css";
import "../styles/condition-cost-snapshot.css";
import "../styles/move-checklist.css";
import "../styles/account-settings.css";
import "../styles/mypage-shell.css";
import "../styles/mypage-buttons.css";

const menus = [
  ["dashboard", "내 대시보드", FaHome],
  ["journey-dashboard", "이사 일정·현황", FaHome],
  ["maru", "개인비서 마루", FaCommentDots],
  ["conditions", "내 이사 조건", FaMapMarkerAlt],
  ["favorites", "관심 목록", FaHeart],
  ["history", "비교 기록", FaChartBar],
  ["policies", "관심 정책", FaHeart],
  ["documents", "계약서 분석 내역", FaFileAlt],
  ["checklist", "이사 체크리스트", FaCheckCircle],
  ["account", "계정 정보", FaUserCircle],
];
// 사이드바는 단일 메뉴와 접히는 그룹으로 나눠 보여줍니다.
const menuGroups = [
  { id: "dashboard" },
  { id: "maru" },
  // 이사 관련 화면은 모두 '이사 관리'에 모으고, 실제 이사 순서(현황 → 조건 → 계약 → 체크리스트)대로 둡니다.
  { id: "move", label: "이사 관리", icon: FaTruckMoving, items: ["journey-dashboard", "conditions", "documents", "checklist"] },
  { id: "saved", label: "관심·기록", icon: FaFolderOpen, items: ["favorites", "history", "policies"] },
  { id: "account" },
];
const menuById = Object.fromEntries(menus.map((menu) => [menu[0], menu]));
const groupOf = (section) => menuGroups.find((group) => group.items?.includes(section))?.id;

function MySidebar({ active, onSelect, userName }) {
  const [open, setOpen] = useState(() => new Set([groupOf(active) ?? "move"]));
  const navRef = useRef(null);
  // 모바일에서는 메뉴가 가로 탭으로 바뀌어 화면 밖으로 밀릴 수 있으므로, 지금 메뉴 탭을 가로 가운데로 옮깁니다(세로 스크롤은 건드리지 않습니다).
  useEffect(() => {
    const nav = navRef.current;
    const current = nav?.querySelector(".my-side-item.active");
    if (!nav || !current || nav.scrollWidth <= nav.clientWidth) return;
    const navBox = nav.getBoundingClientRect();
    const itemBox = current.getBoundingClientRect();
    nav.scrollLeft += itemBox.left - navBox.left - (navBox.width - itemBox.width) / 2;
  }, [active]);
  useEffect(() => {
    const group = groupOf(active);
    if (group) setOpen((current) => (current.has(group) ? current : new Set([...current, group])));
  }, [active]);
  const toggle = (id) =>
    setOpen((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const item = (id, sub = false) => {
    const [, label, Icon] = menuById[id];
    return (
      <button
        type="button"
        key={id}
        className={`my-side-item${sub ? " sub" : ""}${active === id ? " active" : ""}`}
        aria-current={active === id ? "page" : undefined}
        onClick={() => onSelect(id)}
      >
        {!sub && <Icon aria-hidden="true" />}
        <span>{label}</span>
      </button>
    );
  };
  return (
    <aside className="my-side" aria-label="마이페이지 메뉴">
      <div className="my-side-brand">
        <span className="my-side-avatar" aria-hidden="true">{(userName || "회").slice(0, 1)}</span>
        <div>
          <h1>마이페이지</h1>
          <p>{userName || "회원"}님</p>
        </div>
      </div>
      <nav ref={navRef} className="my-side-nav">
        {menuGroups.map((group) => {
          if (!group.items) return item(group.id);
          const Icon = group.icon;
          const expanded = open.has(group.id);
          const hasActive = group.items.includes(active);
          return (
            <div className={`my-side-group${expanded ? " open" : ""}${hasActive ? " has-active" : ""}`} key={group.id}>
              <button
                type="button"
                className="my-side-group-head"
                aria-expanded={expanded}
                aria-controls={`my-side-${group.id}`}
                onClick={() => toggle(group.id)}
              >
                <Icon aria-hidden="true" />
                <span>{group.label}</span>
                <FaChevronDown className="my-side-chevron" aria-hidden="true" />
              </button>
              <div className="my-side-sublist" id={`my-side-${group.id}`}>
                {group.items.map((id) => item(id, true))}
              </div>
            </div>
          );
        })}
      </nav>
    </aside>
  );
}
// 개인비서 마루 페이지 안의 하위 탭입니다. 이사 준비·입주 후 관리는 사이드바 '이사 관리'로 옮겼습니다.
// 섹션 ID는 기존 바로가기(App·대시보드·알림)와 호환되도록 그대로 씁니다.
const maruSections = [
  ["maru", "마루 홈", FaUserCircle],
  ["alerts", "알림 설정", FaBell],
];
const maruSectionIds = new Set(maruSections.map(([id]) => id));
// 이사 준비·입주 후 관리는 '이사 체크리스트' 한 화면으로 합쳤습니다. 예전 링크(App·대시보드·알림)는 체크리스트의 해당 탭으로 엽니다.
const sectionAliases = { moving: "checklist", "move-in": "checklist" };
const checklistStageBySection = { moving: "이사 준비", "move-in": "입주 전후" };

function MaruHub({ active, onSelect, children }) {
  return (
    <section className="maru-hub">
      <nav className="maru-hub-tabs" aria-label="개인비서 마루 메뉴">
        {maruSections.map(([id, label, Icon]) => (
          <button
            type="button"
            key={id}
            className={active === id ? "active" : ""}
            aria-current={active === id ? "page" : undefined}
            onClick={() => onSelect(id)}
          >
            <Icon aria-hidden="true" />
            {label}
          </button>
        ))}
      </nav>
      <div className="maru-hub-body">{children}</div>
    </section>
  );
}
const defaultUserProfile = {
  name: "",
  email: "",
  income: "",
};

function loadUserProfile() {
  try {
    return {
      ...defaultUserProfile,
      ...JSON.parse(window.sessionStorage.getItem("housingUserProfile")),
    };
  } catch {
    return defaultUserProfile;
  }
}

// 홈 시세 카드와 같은 /api/market-prices 응답(실패 시 같은 규칙의 목업)을 씁니다.
// 필터가 풀린 유형은 모든 값을 조합해 각 조합의 시세를 불러옵니다.
function marketCombos(filters) {
  const rooms = filters.room ? [filters.room] : roomTypes;
  const deals = filters.deal ? [filters.deal] : dealTypes;
  return rooms.flatMap((room) => deals.map((deal) => ({ room, deal, key: `${room}|${deal}` })));
}

function useMarketPriceSet(combos) {
  const [markets, setMarkets] = useState({});
  const comboKey = combos.map((combo) => combo.key).join(",");
  useEffect(() => {
    let cancelled = false;
    Promise.all(combos.map((combo) => fetchMarketPrices(combo.room, combo.deal))).then((values) => {
      if (!cancelled) setMarkets(Object.fromEntries(combos.map((combo, index) => [combo.key, values[index]])));
    });
    return () => {
      cancelled = true;
    };
    // comboKey가 같으면 조합도 같으므로 배열 참조 변화로 다시 부르지 않습니다.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [comboKey]);
  return markets;
}

const FAVORITE_ROOM_TYPES = ["원룸", "1.5룸", "투룸"];

function useMonthlyMarkets() {
  const [markets, setMarkets] = useState({});
  useEffect(() => {
    let cancelled = false;
    Promise.all(FAVORITE_ROOM_TYPES.map((roomType) => fetchMarketPrices(roomType, "월세"))).then((values) => {
      if (!cancelled) setMarkets(Object.fromEntries(FAVORITE_ROOM_TYPES.map((roomType, index) => [roomType, values[index]])));
    });
    return () => {
      cancelled = true;
    };
  }, []);
  return markets;
}

function withFavoritePrices(region, markets) {
  const [studio, oneHalf, twoRoom] = FAVORITE_ROOM_TYPES.map((roomType) => findMarketRegion(markets[roomType]?.regions, region.name));
  return {
    ...region,
    marketId: studio?.id ?? null,
    marketLabel: studio?.label ?? null,
    studio: studio ? formatPrice(studio.snapshot) : "시세 없음",
    oneHalf: oneHalf ? formatPrice(oneHalf.snapshot) : "-",
    twoRoom: twoRoom ? formatPrice(twoRoom.snapshot) : "-",
    change: studio ? studio.snapshot.change : null,
    insufficient: !studio || studio.snapshot.samples < 10,
  };
}

function ChangeText({ change }) {
  if (change === null || change === undefined) return "-";
  if (change === 0) return "– 0%";
  return `${change > 0 ? "▲" : "▼"}${Math.abs(change)}%`;
}

// 최근 중위값: 월세는 보증금·월세 두 줄, 전세는 보증금 한 줄로 보여 줍니다.
function PriceText({ snapshot }) {
  if (!snapshot) return "시세 없음";
  if (snapshot.rent === null) return <>전세 {formatDeposit(snapshot.deposit)}원</>;
  return <>보증금 {formatDeposit(snapshot.deposit)}원<br />월세 {snapshot.rent}만원</>;
}

const changeClass = (change, prefix) => (change > 0 ? `${prefix}-up` : change < 0 ? `${prefix}-down` : "");


function formatViewedAt(viewedAt) {
  const minutes = Math.max(0, Math.floor((Date.now() - viewedAt) / 60000));
  if (minutes < 1) return "방금 전";
  if (minutes < 60) return `${minutes}분 전`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}시간 전`;
  return `${Math.floor(hours / 24)}일 전`;
}

function loadFavoriteRegions() {
  const recentRegions = loadRecentRegions();
  return loadFavoriteRegionNames().flatMap((name) => {
    const recent = recentRegions.find((region) => region.name === name);
    if (!recent) return [];
    return [{
      id: `favorite-${name}`,
      name,
      type: recent.source === "maru" ? "마루 추천" : "지역 검색",
      memo: "최근 본 지역에서 관심 목록에 추가했어요.",
      addedAt: formatViewedAt(recent.viewedAt),
    }];
  });
}

function Dashboard({ onNavigate, onOpenTab, onCompareRegions, onOpenRegionSearch, userName, plan, onOpenJourney }) {
  const [filters, setFilters] = useState({ room: "원룸", deal: "월세" });
  const [regionFilter, setRegionFilter] = useState("전체");
  const [selected, setSelected] = useState([]);
  const [favorites, setFavorites] = useState(loadFavoriteRegionNames);
  const [notice, setNotice] = useState("");
  const combos = marketCombos(filters);
  const markets = useMarketPriceSet(combos);
  const showType = combos.length > 1;
  const filterLabel = `${filters.room ?? "전체 방 유형"} · ${filters.deal ?? "전체 거래 유형"}`;
  const recentRegions = loadRecentRegions().map((region) => {
    const prices = combos.map((combo) => {
      const matched = findMarketRegion(markets[combo.key]?.regions, region.name);
      return {
        key: combo.key,
        label: `${combo.room} · ${combo.deal}`,
        marketLabel: matched?.label ?? null,
        snapshot: matched?.snapshot ?? null,
        change: matched ? matched.snapshot.change : null,
      };
    });
    return {
      id: `${region.source}-${region.name}`,
      name: region.name,
      type: region.source === "maru" ? "마루 추천" : "지역 검색",
      viewed: formatViewedAt(region.viewedAt),
      marketLabel: prices.find((price) => price.marketLabel)?.marketLabel ?? null,
      prices,
    };
  });
  const regions = recentRegions.filter(
    (region) => regionFilter === "전체" || region.type === regionFilter,
  );
  const largestChange = recentRegions
    .flatMap((region) => region.prices.filter((price) => price.snapshot).map((price) => ({ name: region.name, label: price.label, change: price.change })))
    .sort((left, right) => Math.abs(right.change) - Math.abs(left.change))[0];
  const toggleSelected = (id) => {
    if (selected.includes(id)) {
      setSelected(selected.filter((item) => item !== id));
      return;
    }
    if (selected.length === 3) {
      setNotice("비교는 최대 3곳까지 선택할 수 있어요.");
      return;
    }
    setNotice("");
    setSelected([...selected, id]);
  };
  const toggleFavorite = (name) => setFavorites(toggleFavoriteRegion(name));
  return (
    <section className="my-dashboard">
      <DashboardOverview plan={plan} userName={userName} onOpenTab={onOpenTab} onOpenJourney={onOpenJourney} />
      <nav className="dashboard-shortcuts" aria-label="주거 관리 바로가기">
        {[["관심 지역", `${favorites.length}곳 저장됨`, "favorites"], ["비교 기록", "저장한 비교 보기", "history"], ["계약 서류", "분석 내역 보기", "documents"], ["관심 정책", "저장한 자료 보기", "policies"]].map(([label, detail, tab]) => <button type="button" key={tab} onClick={() => onOpenTab(tab)}><strong>{label}</strong><span>{detail}</span></button>)}
      </nav>
      <section className="dashboard-table-card">
        <div className="dashboard-card-head">
          <h3>최근 본 지역</h3>
          <div className="dashboard-chip-list">
            {["전체", "마루 추천", "지역 검색"].map((item) => (
              <button
                type="button"
                className={regionFilter === item ? "active" : ""}
                key={item}
                onClick={() => setRegionFilter(item)}
              >
                {item}
              </button>
            ))}
          </div>
        </div>
        <FilterBar value={filters} onChange={setFilters} />
        <p className="dashboard-market-note"><strong>시세 예시</strong> {filterLabel} 기준{largestChange ? ` · 최근 본 지역 중 1년 변동폭이 가장 큰 곳은 ${largestChange.name}${showType ? `(${largestChange.label})` : ""}입니다.` : " · 지역을 둘러보면 탐색 기록을 이곳에서 비교할 수 있어요."}</p>
        {!regions.length && <MyEmptyState icon={FaMapMarkerAlt} title={recentRegions.length ? "이 분류의 탐색 기록이 없어요" : "아직 살펴본 지역이 없어요"} description="동네를 둘러보면 시세와 1년 추이를 여기서 비교할 수 있어요." actionLabel="지역 둘러보기" onAction={() => onNavigate("property-map-search")} />}
        {regions.length > 0 && <>
        <div className="dashboard-table-wrap">
          <table className="dashboard-table">
            <thead>
              <tr>
                <th>선택</th>
                <th>지역</th>
                {showType && <th>유형</th>}
                <th>1년 추이</th>
                <th>최근 중위값</th>
                <th>1년 변동</th>
                <th>표본</th>
                <th>관심</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {regions.map((region, regionIndex) => {
                const span = region.prices.length;
                const select = (event) => {
                  if (event.target.closest("input, button, a")) return;
                  toggleSelected(region.id);
                };
                return region.prices.map((price, index) => (
                  <tr
                    className={`dashboard-selectable-row${span > 1 ? " dashboard-combo-row" : ""}${index === 0 ? " first" : ""}${index === span - 1 ? " last" : ""}${regionIndex === regions.length - 1 ? " final-group" : ""}`}
                    key={`${region.id}-${price.key}`}
                    onClick={select}
                  >
                    {index === 0 && <>
                      <td rowSpan={span}>
                        <input
                          type="checkbox"
                          checked={selected.includes(region.id)}
                          onChange={() => toggleSelected(region.id)}
                          aria-label={`${region.name} 비교 선택`}
                        />
                      </td>
                      <td className="dashboard-region-cell" rowSpan={span}>
                        <b>
                          {region.name}
                          <span
                            className={`dashboard-badge ${region.type === "마루 추천" ? "candidate" : ""}`}
                          >
                            {region.type}
                          </span>
                        </b>
                        <small>
                          최근 조회 {region.viewed}
                          {region.marketLabel && region.marketLabel !== region.name && ` · ${region.marketLabel} 시세`}
                        </small>
                      </td>
                    </>}
                    {showType && <td className="dashboard-combo-type">{price.label}</td>}
                    <td>
                      {price.snapshot ? <TrendChart values={price.snapshot.series} compact /> : "-"}
                    </td>
                    <td>
                      <PriceText snapshot={price.snapshot} />
                    </td>
                    <td className={changeClass(price.change, "dashboard")}>
                      <ChangeText change={price.change} />
                    </td>
                    <td>{price.snapshot ? `${price.snapshot.samples}건` : "-"}</td>
                    {index === 0 && <>
                      <td rowSpan={span}>
                        <button
                          type="button"
                          className="dashboard-star"
                          onClick={() => toggleFavorite(region.name)}
                          aria-label={`${region.name} 관심 토글`}
                        >
                          {favorites.includes(region.name) ? "★" : "☆"}
                        </button>
                      </td>
                      <td rowSpan={span}>
                        <button
                          type="button"
                          className="dashboard-detail"
                          onClick={() => onOpenRegionSearch(region.name)}
                        >
                          상세
                        </button>
                      </td>
                    </>}
                  </tr>
                ));
              })}
            </tbody>
          </table>
        </div>
        {/* 좁은 화면(760px 이하)에서는 표 대신 지역별 카드로 보여 줍니다. */}
        <ul className="dashboard-region-cards" aria-label="최근 본 지역">
          {regions.map((region) => (
            <li className={`dashboard-region-card${selected.includes(region.id) ? " selected" : ""}`} key={region.id}>
              <div className="dashboard-region-card-head">
                <input
                  type="checkbox"
                  checked={selected.includes(region.id)}
                  onChange={() => toggleSelected(region.id)}
                  aria-label={`${region.name} 비교 선택`}
                />
                <div className="dashboard-region-card-title">
                  <b>{region.name}<span className={`dashboard-badge ${region.type === "마루 추천" ? "candidate" : ""}`}>{region.type}</span></b>
                  <small>최근 조회 {region.viewed}{region.marketLabel && region.marketLabel !== region.name && ` · ${region.marketLabel} 시세`}</small>
                </div>
                <button type="button" className="dashboard-star" onClick={() => toggleFavorite(region.name)} aria-label={`${region.name} 관심 토글`}>
                  {favorites.includes(region.name) ? "★" : "☆"}
                </button>
              </div>
              <ul className="dashboard-region-card-prices">
                {region.prices.map((price) => (
                  <li key={price.key}>
                    {showType && <span className="dashboard-region-card-type">{price.label}</span>}
                    <div className="dashboard-region-card-price"><PriceText snapshot={price.snapshot} /></div>
                    <div className="dashboard-region-card-trend">
                      {price.snapshot && <TrendChart values={price.snapshot.series} compact />}
                      <span className={changeClass(price.change, "dashboard")}><ChangeText change={price.change} /></span>
                      <small>{price.snapshot ? `표본 ${price.snapshot.samples}건` : ""}</small>
                    </div>
                  </li>
                ))}
              </ul>
              <button type="button" className="dashboard-detail dashboard-region-card-detail" onClick={() => onOpenRegionSearch(region.name)}>상세 보기</button>
            </li>
          ))}
        </ul>
        </>}
        <div className="dashboard-compare-bar">
          <span>
            {notice ||
              (selected.length
                ? `${selected.length}곳 선택됨`
                : "지역을 2~3곳 선택해 비교하세요.")}
          </span>
          <button
            type="button"
            disabled={selected.length < 2}
            onClick={() => onCompareRegions(recentRegions.filter((region) => selected.includes(region.id)).map((region) => region.name))}
          >
            선택한 {selected.length}곳 비교
          </button>
        </div>
        <p className="dashboard-note">
          * 홈 시세 카드와 같은 {Object.values(markets).find((item) => item?.baseMonth)?.baseMonth ?? ""} 기준 중위값·표본 수예요. 데모
          데이터이며, 실제 계약 전 최신 매물 정보를 확인해야 합니다.
        </p>
      </section>

    </section>
  );
}

function FavoriteRegions({ onNavigate }) {
  const [regions, setRegions] = useState(loadFavoriteRegions);
  const markets = useMonthlyMarkets();
  const pricedRegions = regions.map((region) => withFavoritePrices(region, markets));
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState("recent");
  const [view, setView] = useState("card");
  const [selected, setSelected] = useState([]);
  const [memoTarget, setMemoTarget] = useState(null);
  const [toast, setToast] = useState(null);
  const [notice, setNotice] = useState("");
  const status = "ready";
  const hasOneHalf = pricedRegions.some((region) => region.oneHalf !== "-");
  const hasTwoRoom = pricedRegions.some((region) => region.twoRoom !== "-");
  const visible = [...pricedRegions]
    .filter((region) => region.name.includes(query.trim()))
    .sort((left, right) =>
      sort === "name"
        ? left.name.localeCompare(right.name, "ko")
        : sort === "change"
          ? Math.abs(right.change ?? 0) - Math.abs(left.change ?? 0)
          : 0,
    );
  const toggleSelect = (id) => {
    if (selected.includes(id)) {
      setSelected(selected.filter((item) => item !== id));
      return;
    }
    if (selected.length === 3) {
      setNotice("비교는 최대 3곳까지 선택할 수 있어요.");
      return;
    }
    setNotice("");
    setSelected([...selected, id]);
  };
  const removeFavorite = (region) => {
    toggleFavoriteRegion(region.name);
    setRegions(regions.filter((item) => item.id !== region.id));
    setSelected(selected.filter((id) => id !== region.id));
    setToast({
      text: `${region.name}을 관심 목록에서 해제했어요.`,
      undo: () => {
        toggleFavoriteRegion(region.name);
        setRegions(loadFavoriteRegions());
      },
    });
    window.setTimeout(() => setToast(null), 4200);
  };
  const saveMemo = (memo) => {
    setRegions((items) =>
      items.map((item) =>
        item.id === memoTarget.id ? { ...item, memo } : item,
      ),
    );
    setMemoTarget(null);
  };
  if (status === "loading")
    return (
      <section className="favorite-page">
        <div className="favorite-skeleton" />
        <div className="favorite-skeleton" />
      </section>
    );
  if (status === "error")
    return (
      <section className="favorite-empty">
        관심 지역을 불러오지 못했어요. <button type="button">다시 시도</button>
      </section>
    );
  if (!regions.length)
    return (
      <MyEmptyState card icon={FaHeart} title="관심 목록이 비어 있어요" description="마음에 드는 동네에 별을 눌러 두면 여기에 모여요. 모아 둔 동네끼리 시세를 비교할 수 있어요." actionLabel="지역 둘러보기" onAction={() => onNavigate("property-map-search")} />
    );
  return (
    <section className="favorite-page">
      <header className="favorite-head">
        <div>
          <h2>
            관심 목록 <span>{regions.length}</span>
          </h2>
          <p>저장한 지역의 월세 시세(홈 시세 카드와 같은 기준)와 메모를 확인하세요.</p>
        </div>
        <a href="/regions" target="_blank" rel="noreferrer">
          지역 추가
        </a>
      </header>
      <div className="favorite-toolbar">
        <input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="지역 검색"
          aria-label="관심 지역 검색"
        />
        <select
          value={sort}
          onChange={(event) => setSort(event.target.value)}
          aria-label="관심 지역 정렬"
        >
          <option value="recent">최근 추가순</option>
          <option value="name">이름순</option>
          <option value="change">1년 변동률순</option>
        </select>
        <div className="favorite-view-toggle">
          <button
            type="button"
            className={view === "card" ? "active" : ""}
            onClick={() => setView("card")}
          >
            카드
          </button>
          <button
            type="button"
            className={view === "list" ? "active" : ""}
            onClick={() => setView("list")}
          >
            목록
          </button>
        </div>
        <button
          type="button"
          className="favorite-compare"
          disabled={selected.length < 2}
          onClick={() =>
            window.open(
              links.compare(selected),
              "_blank",
              "noopener,noreferrer",
            )
          }
        >
          선택 지역 비교
        </button>
      </div>
      {notice && <p className="favorite-notice">{notice}</p>}
      {view === "card" ? (
        <div className="favorite-grid">
          {visible.map((region) => (
            <FavoriteRegionCard
              key={region.id}
              region={region}
              selected={selected.includes(region.id)}
              selectionFull={
                selected.length === 3 && !selected.includes(region.id)
              }
              onSelect={() => toggleSelect(region.id)}
              onRemove={() => removeFavorite(region)}
              onMemo={() => setMemoTarget(region)}
            />
          ))}
        </div>
      ) : (
        <div className="favorite-list-wrap">
          <table className="favorite-list">
            <thead>
              <tr>
                <th>선택</th>
                <th>지역</th>
                <th>원룸</th>
                {hasOneHalf && <th>1.5룸</th>}
                {hasTwoRoom && <th>투룸</th>}
                <th>1년 변동</th>
                <th>메모</th>
                <th>추가일</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {visible.map((region) => (
                <tr key={region.id}>
                  <td>
                    <input
                      type="checkbox"
                      checked={selected.includes(region.id)}
                      disabled={
                        selected.length === 3 && !selected.includes(region.id)
                      }
                      title={
                        selected.length === 3 && !selected.includes(region.id)
                          ? "최대 3곳까지 선택할 수 있어요."
                          : ""
                      }
                      onChange={() => toggleSelect(region.id)}
                    />
                  </td>
                  <td>
                    <b>{region.name}</b>
                    <span
                      className={`favorite-badge ${region.type === "후보" ? "candidate" : ""}`}
                    >
                      {region.type}
                    </span>
                  </td>
                  <td>{region.studio}</td>
                  {hasOneHalf && <td>{region.oneHalf}</td>}
                  {hasTwoRoom && <td>{region.twoRoom}</td>}
                  <td className={changeClass(region.change, "favorite")}>
                    <ChangeText change={region.change} />
                  </td>
                  <td>
                    <button
                      type="button"
                      className="favorite-memo-button"
                      onClick={() => setMemoTarget(region)}
                    >
                      {region.memo}
                    </button>
                  </td>
                  <td>{region.addedAt}</td>
                  <td>
                    <button
                      type="button"
                      className="favorite-star"
                      onClick={() => removeFavorite(region)}
                    >
                      ★
                    </button>{" "}
                    <a
                      href={links.region(region.marketId ?? region.id)}
                      target="_blank"
                      rel="noreferrer"
                    >
                      상세
                    </a>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {memoTarget && (
        <div className="favorite-modal-backdrop">
          <form
            className="favorite-modal"
            onSubmit={(event) => {
              event.preventDefault();
              saveMemo(new FormData(event.currentTarget).get("memo"));
            }}
          >
            <h3>{memoTarget.name} 메모</h3>
            <textarea
              name="memo"
              defaultValue={memoTarget.memo}
              maxLength="80"
            />
            <div>
              <button type="button" onClick={() => setMemoTarget(null)}>
                취소
              </button>
              <button type="submit">저장</button>
            </div>
          </form>
        </div>
      )}
      {toast && (
        <div className="favorite-toast" role="status">
          {toast.text}
          <button
            type="button"
            onClick={() => {
              toast.undo();
              setToast(null);
            }}
          >
            실행 취소
          </button>
        </div>
      )}
    </section>
  );
}

function FavoriteRegionCard({
  region,
  selected,
  selectionFull,
  onSelect,
  onRemove,
  onMemo,
}) {
  return (
    <article className="favorite-region-card">
      <div className="favorite-card-top">
        <input
          type="checkbox"
          checked={selected}
          disabled={selectionFull}
          title={selectionFull ? "최대 3곳까지 선택할 수 있어요." : ""}
          onChange={onSelect}
          aria-label={`${region.name} 비교 선택`}
        />
        <button
          type="button"
          className="favorite-star"
          onClick={onRemove}
          aria-label={`${region.name} 관심 해제`}
        >
          ★
        </button>
      </div>
      <h3>
        {region.name}
        <span
          className={`favorite-badge ${region.type === "후보" ? "candidate" : ""}`}
        >
          {region.type}
        </span>
      </h3>
      <dl>
        <div>
          <dt>원룸</dt>
          <dd>{region.studio}</dd>
        </div>
        {region.oneHalf !== "-" && <div><dt>1.5룸</dt><dd>{region.oneHalf}</dd></div>}
        {region.twoRoom !== "-" && <div><dt>투룸</dt><dd>{region.twoRoom}</dd></div>}
      </dl>
      <div className="favorite-card-meta">
        <b className={changeClass(region.change, "favorite")}>
          1년 <ChangeText change={region.change} />
        </b>
        {region.insufficient && <span>{region.marketLabel ? "표본 부족" : "시세 미제공 지역"}</span>}
      </div>
      <button type="button" className="favorite-memo-button" onClick={onMemo}>
        {region.memo}
      </button>
      <footer>
        <small>추가일 {region.addedAt}</small>
        <a href={links.region(region.marketId ?? region.id)} target="_blank" rel="noreferrer">
          상세
        </a>
      </footer>
    </article>
  );
}

const compareHistorySeed = [
  {
    id: "compare-1",
    name: "대전 유성구 vs 충남 아산시",
    regions: [
      { name: "대전 유성구", type: "출발지" },
      { name: "충남 아산시", type: "후보" },
    ],
    ids: ["yuseong", "asan"],
    room: "원룸",
    deal: "월세",
    date: "2026.11.22 14:30",
    summary: "원룸 월세 중위값 차이 ▲7만, 당시 기준",
    label: "당시 기준 · 2026.11",
    values: [
      ["대전 유성구", "45만원", "58만원", "76만원"],
      ["충남 아산시", "38만원", "49만원", "65만원"],
    ],
  },
  {
    id: "compare-2",
    name: "대전 유성구 vs 광주 북구",
    regions: [
      { name: "대전 유성구", type: "출발지" },
      { name: "광주 북구", type: "후보" },
    ],
    ids: ["yuseong", "bukgu"],
    room: "1.5룸",
    deal: "월세",
    date: "2026.11.18 11:10",
    summary: "1.5룸 표본 부족 지역이 있어 확인 필요",
    label: "당시 기준 · 2026.11",
    values: [
      ["대전 유성구", "45만원", "58만원", "76만원"],
      ["광주 북구", "41만원", "-", "69만원"],
    ],
  },
  {
    id: "compare-3",
    name: "충남 아산시 vs 광주 북구",
    regions: [
      { name: "충남 아산시", type: "출발지" },
      { name: "광주 북구", type: "후보" },
    ],
    ids: ["asan", "bukgu"],
    room: "투룸",
    deal: "전세",
    date: "2026.10.31 09:40",
    summary: "투룸 보증금 중위값 차이 ▲1,200만",
    label: "당시 기준 · 2026.10",
    values: [
      ["충남 아산시", "38만원", "49만원", "65만원"],
      ["광주 북구", "41만원", "-", "69만원"],
    ],
  },
];

function LegacyCompareHistory({ onNavigate }) {
  const [items, setItems] = useState(compareHistorySeed);
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState("recent");
  const [room, setRoom] = useState("전체");
  const [expanded, setExpanded] = useState(null);
  const [renameTarget, setRenameTarget] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [toast, setToast] = useState(null);
  const status = "ready";
  const visible = [...items]
    .filter(
      (item) =>
        item.name.includes(query.trim()) ||
        item.regions.some((region) => region.name.includes(query.trim())),
    )
    .filter((item) => room === "전체" || item.room === room)
    .sort((left, right) =>
      sort === "name"
        ? left.name.localeCompare(right.name, "ko")
        : compareHistorySeed.findIndex((item) => item.id === left.id) -
          compareHistorySeed.findIndex((item) => item.id === right.id),
    );
  const remove = () => {
    const removed = deleteTarget;
    setItems(items.filter((item) => item.id !== removed.id));
    setDeleteTarget(null);
    setToast({
      text: "비교 기록을 삭제했어요.",
      undo: () => setItems((current) => [removed, ...current]),
    });
    window.setTimeout(() => setToast(null), 4200);
  };
  if (status === "loading")
    return (
      <section className="compare-history">
        {[1, 2, 3].map((item) => (
          <div className="compare-skeleton" key={item} />
        ))}
      </section>
    );
  if (status === "error")
    return (
      <section className="compare-empty">
        비교 기록을 불러오지 못했어요. <button type="button">다시 시도</button>
      </section>
    );
  if (!items.length)
    return (
      <section className="compare-empty">
        저장한 비교가 없어요 ·{" "}
        <button
          type="button"
          onClick={() => onNavigate("property-recommendations")}
        >
          지역 비교하러 가기
        </button>
      </section>
    );
  return (
    <section className="compare-history">
      <header className="compare-history-head">
        <h2>비교 기록</h2>
        <p>저장한 지역 비교를 다시 열어볼 수 있어요.</p>
      </header>
      <div className="compare-history-toolbar">
        <input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="이름·지역 검색"
          aria-label="비교 기록 검색"
        />
        <select
          value={sort}
          onChange={(event) => setSort(event.target.value)}
          aria-label="비교 기록 정렬"
        >
          <option value="recent">최근 비교순</option>
          <option value="name">이름순</option>
        </select>
        <div className="compare-room-filter">
          {["전체", "원룸", "1.5룸", "투룸"].map((item) => (
            <button
              type="button"
              className={room === item ? "active" : ""}
              key={item}
              onClick={() => setRoom(item)}
            >
              {item}
            </button>
          ))}
        </div>
      </div>
      <div className="compare-history-list">
        {visible.map((item) => (
          <article className="compare-history-card" key={item.id}>
            <div className="compare-history-top">
              <div>
                <h3>{item.name}</h3>
                <div className="compare-region-chips">
                  {item.regions.map((region) => (
                    <span
                      className={region.type === "후보" ? "candidate" : ""}
                      key={region.name}
                    >
                      {region.name} · {region.type}
                    </span>
                  ))}
                </div>
              </div>
              <small className="compare-history-date">
                비교 일시 {item.date}
              </small>
            </div>
            <div className="compare-history-details">
              <p>
                <b>
                  {item.room} · {item.deal}
                </b>
                <br />
                {item.summary}
              </p>
              <span className="compare-history-badge">{item.label}</span>
              <a
                className="dashboard-detail"
                href={links.compare(item.ids, item.room, item.deal)}
                target="_blank"
                rel="noreferrer"
              >
                다시 보기
              </a>
            </div>
            <div className="compare-history-actions">
              <button type="button" onClick={() => setRenameTarget(item)}>
                이름 변경
              </button>
              <button type="button" onClick={() => setDeleteTarget(item)}>
                삭제
              </button>
            </div>
            <div className="compare-history-expand">
              <button
                type="button"
                onClick={() =>
                  setExpanded(expanded === item.id ? null : item.id)
                }
              >
                {expanded === item.id
                  ? "당시 중위값 접기 −"
                  : "당시 중위값 보기 +"}
              </button>
              {expanded === item.id && (
                <>
                  <table className="compare-mini-table">
                    <thead>
                      <tr>
                        <th>지역</th>
                        <th>원룸</th>
                        <th>1.5룸</th>
                        <th>투룸</th>
                      </tr>
                    </thead>
                    <tbody>
                      {item.values.map((value) => (
                        <tr key={value[0]}>
                          {value.map((cell) => (
                            <td key={cell}>{cell}</td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <p className="compare-history-note">
                    * 당시 수집한 값이므로 현재 중위값과 다를 수 있어요.
                  </p>
                </>
              )}
            </div>
          </article>
        ))}
      </div>
      {renameTarget && (
        <div className="compare-modal-backdrop">
          <form
            className="compare-modal"
            onSubmit={(event) => {
              event.preventDefault();
              const name = new FormData(event.currentTarget)
                .get("name")
                ?.toString()
                .trim();
              if (name) {
                setItems(
                  items.map((item) =>
                    item.id === renameTarget.id ? { ...item, name } : item,
                  ),
                );
                setRenameTarget(null);
              }
            }}
          >
            <h3>비교 이름 변경</h3>
            <input name="name" defaultValue={renameTarget.name} />
            <div>
              <button type="button" onClick={() => setRenameTarget(null)}>
                취소
              </button>
              <button type="submit">저장</button>
            </div>
          </form>
        </div>
      )}
      {deleteTarget && (
        <div className="compare-modal-backdrop">
          <section className="compare-modal">
            <h3>비교 기록을 삭제할까요?</h3>
            <p>{deleteTarget.name} 기록만 삭제됩니다.</p>
            <div>
              <button type="button" onClick={() => setDeleteTarget(null)}>
                취소
              </button>
              <button type="button" className="danger" onClick={remove}>
                삭제
              </button>
            </div>
          </section>
        </div>
      )}
      {toast && (
        <div className="compare-toast" role="status">
          {toast.text}
          <button
            type="button"
            onClick={() => {
              toast.undo();
              setToast(null);
            }}
          >
            실행 취소
          </button>
        </div>
      )}
    </section>
  );
}

function getComparisonSummary(properties = []) {
  const costItems = properties.filter((property) => Number.isFinite(property.rent) && Number.isFinite(property.maintenance));
  const areaItems = properties.filter((property) => Number.isFinite(property.area));
  const scoreItems = properties.filter((property) => Number.isFinite(property.score));
  if (costItems.length < 2 && areaItems.length < 2 && scoreItems.length < 2) return null;

  const lowestCost = costItems.length >= 2 ? costItems.reduce((best, property) => property.rent + property.maintenance < best.rent + best.maintenance ? property : best) : null;
  const largestArea = areaItems.length >= 2 ? areaItems.reduce((best, property) => property.area > best.area ? property : best) : null;
  const bestScore = scoreItems.length >= 2 ? scoreItems.reduce((best, property) => property.score > best.score ? property : best) : null;

  if (bestScore) {
    const summary = [`${bestScore.title}은(는) AI 추천 점수 ${bestScore.score}점으로 현재 조건에서 가장 합리적인 선택이에요.`];
    if (lowestCost && lowestCost.title !== bestScore.title) summary.push(`월 고정비를 최소화하려면 ${lowestCost.title}을(를) 대안으로 볼 수 있어요.`);
    if (largestArea && largestArea.title !== bestScore.title) summary.push(`더 넓은 면적이 우선이면 ${largestArea.title}도 함께 확인하세요.`);
    return summary.join(" ");
  }

  if (lowestCost) return `월 고정비 기준으로는 ${lowestCost.title}이(가) 가장 합리적인 선택이에요.${largestArea && largestArea.title !== lowestCost.title ? ` 넓은 면적이 우선이면 ${largestArea.title}도 함께 확인하세요.` : ""}`;
  return `넓은 면적이 중요하면 ${largestArea.title}을(를) 먼저 확인하세요.`;
}

function CompareHistory({ onNavigate }) {
  const [items, setItems] = useState(loadRegionCompareHistory);
  const [deleteTarget, setDeleteTarget] = useState(null);

  const remove = () => {
    setItems(removeRegionComparison(deleteTarget.id));
    setDeleteTarget(null);
  };

  if (!items.length) {
    return <MyEmptyState card icon={FaChartBar} title="저장한 비교가 없어요" description="지역을 2~3곳 골라 비교하면 결과가 여기에 저장돼요." actionLabel="지역 비교하러 가기" onAction={() => onNavigate("property-map-search")} />;
  }

  return <section className="compare-history">
    <header className="compare-history-head"><h2>비교 기록</h2><p>지도에서 직접 비교한 매물 기록이에요.</p></header>
    <div className="compare-history-list">
      {items.map((item) => <article className="compare-history-card" key={item.id}>
        <div className="compare-history-top"><div><h3>{item.regions.join(" vs ")}</h3><div className="compare-region-chips">{item.regions.map((region) => <span key={region}>{region}</span>)}</div></div><small className="compare-history-date">비교 시각 {formatViewedAt(item.comparedAt)}</small></div>
        <div className="compare-history-details"><p><b>AI 요약</b><br />{getComparisonSummary(item.properties) ?? "이전 비교 기록에는 요약에 필요한 수치가 없어요. 새로 비교하면 비용·면적·추천 점수 요약을 확인할 수 있어요."}</p></div>
        <div className="compare-history-actions"><button type="button" onClick={() => setDeleteTarget(item)}>삭제</button></div>
      </article>)}
    </div>
    {deleteTarget && <div className="compare-modal-backdrop"><section className="compare-modal"><h3>비교 기록을 삭제할까요?</h3><p>이 기록은 삭제 후 복구할 수 없어요.</p><div><button type="button" onClick={() => setDeleteTarget(null)}>취소</button><button type="button" className="danger" onClick={remove}>삭제</button></div></section></div>}
  </section>;
}

function ConditionCostSnapshot({ conditions, profile }) {
  const rent =
    conditions.dealType === "전세" ? 0 : (conditions.rentBudget ?? 0);
  const maintenance = 7;
  const commute = conditions.maxCommute;
  const transport =
    commute === null ? 8 : commute <= 30 ? 6 : commute <= 50 ? 8 : 11;
  // 월 평균 지출을 입력했으면(식비·교통비·통신비·구독 포함) 그 값을, 아니면 기본 추정치를 쓴다
  const livingInput = conditions.monthlyExpense?.total ?? null;
  const living = livingInput ?? 40 + transport + 26;
  const total = rent + maintenance + living;
  const income = conditions.income?.amount || Number(profile.income) || 250;
  const rate = Math.min(Math.round((total / income) * 100), 100);
  const basis = `${conditions.income ? "입력한 월 소득" : "계정 정보의 월 소득"}과 ${livingInput !== null ? "입력한 월 지출·월세" : "월세·통근 조건"}을 기준으로 계산했어요.`;
  return (
    <section className="condition-cost-snapshot">
      <div>
        <h3>내 조건 기반 간이 생활비</h3>
        <p>{basis}</p>
        <div className="condition-cost-breakdown">
          <span>
            주거비<b>{rent + maintenance}만원</b>
          </span>
          <span>
            {livingInput !== null ? "생활비" : "교통비"}
            <b>{livingInput !== null ? living : transport}만원</b>
          </span>
          <span>
            예상 총지출<b>{total}만원</b>
          </span>
        </div>
      </div>
      <div className="condition-cost-rate" style={{ "--rate": rate }}>
        <b>{rate}%</b>
        <small>지출 비율</small>
      </div>
    </section>
  );
}

function ConditionsDashboard({ conditions, userProfile, onEdit, onNavigate }) {
  if (!conditions) {
    return (
      <MyEmptyState card icon={FaClipboardList} title="아직 입력한 이사 조건이 없어요" description="희망 지역, 예산, 방 구조 같은 기본 정보를 입력하면 여기에 보이고 매물 추천에도 반영돼요." actionLabel="기본 정보 입력하기" onAction={() => onNavigate("onboarding")} />
    );
  }
  const rows = buildConditionRows(conditions);
  const answered = rows.filter(
    (row) => row.value && row.value !== SKIPPED,
  ).length;
  const area = conditions.targetRegions.length
    ? conditions.targetRegions.map(formatRegionShort).join(", ")
    : formatRegionShort(conditions.region);
  const budget =
    conditions.dealType === "전세"
      ? `전세 보증금 ${formatManwon(conditions.depositBudget) || "-"} 이하`
      : `보증금 ${formatManwon(conditions.depositBudget) || "-"} · 월세 ${formatManwon(conditions.rentBudget) || "-"} 이하`;

  return (
    <section className="my-panel my-conditions-panel">
      <div className="my-condition-head">
        <div>
          <p>
            로그인 후 입력한 기본 정보예요. [수정]으로 고치면 매물 추천에도 함께
            반영돼요.
          </p>
        </div>
      </div>
      <dl>
        {rows.map((row) => (
          <div key={row.stepId}>
            <dt className="shrink-0 basis-28 break-keep md:basis-auto">
              {row.label}
            </dt>
            <dd className="flex min-w-0 flex-wrap items-center justify-end gap-x-3 gap-y-1 text-right break-keep">
              <span
                className={
                  !row.value
                    ? "text-danger-600"
                    : row.value === SKIPPED
                      ? "font-medium text-ink-500"
                      : ""
                }
              >
                {row.value || "입력이 필요해요"}
              </span>
              <button
                type="button"
                aria-label={`${row.label} 수정`}
                onClick={() => onEdit(row.stepId)}
                className="condition-edit-btn my-btn-own"
              >
                <FaPen aria-hidden="true" />
                수정
              </button>
            </dd>
          </div>
        ))}
      </dl>
      <div className="my-condition-insights">
        <article>
          <span>조건 입력 완성도</span>
          <b>
            {answered} / {rows.length}
          </b>
          <i>
            <em style={{ width: `${(answered / rows.length) * 100}%` }} />
          </i>
          <small>
            {answered === rows.length
              ? "추천에 쓰는 조건을 모두 입력했어요."
              : "건너뛴 항목을 입력하면 추천 정확도가 높아져요."}
          </small>
        </article>
      </div>
      <ConditionCostSnapshot conditions={conditions} profile={userProfile} />
      <article className="my-condition-recommend">
        <div>
          <span>현재 조건 기준 추천</span>
          <b>
            {area} {conditions.roomTypes.join("·")}
          </b>
          <small>
            {budget}
            {conditions.maxCommute !== null
              ? ` · 출퇴근 ${conditions.maxCommute}분 이내`
              : ""}
          </small>
        </div>
        <button
          type="button"
          className="condition-recommend-btn my-btn-own"
          onClick={() => onNavigate("property-recommendations")}
        >
          추천 매물 보기
          <FaArrowRight aria-hidden="true" />
        </button>
      </article>
      <button
        className="condition-more-link my-btn-own"
        type="button"
        onClick={() => onNavigate("property-map-search")}
      >
        <FaSlidersH aria-hidden="true" />
        상세 매물 조건에서 이어서 설정하기
        <FaChevronRight aria-hidden="true" />
      </button>
    </section>
  );
}

const checklistSeed = [
  {
    id: "registry",
    stage: "계약 전",
    title: "등기부등본 확인하기",
    description: "소유자, 근저당권, 선순위 권리를 확인해요.",
    due: 2,
    link: "계약서 분석 내역",
    region: false,
  },
  {
    id: "draft",
    stage: "계약 전",
    title: "계약서 초안 검토 요청하기",
    description: "특약과 보증금 반환 조건을 미리 점검해요.",
    due: 3,
    link: "계약서 분석 내역",
    region: false,
  },
  {
    id: "date",
    stage: "계약 시",
    title: "확정일자 받기",
    description: "계약 후 주민센터 또는 온라인에서 신청해요.",
    due: 5,
    link: "주거지원 정책",
    region: false,
  },
  {
    id: "movein",
    stage: "입주 전후",
    title: "전입신고",
    description: "새 주소지 관할 주민센터 또는 온라인으로 처리해요.",
    due: 1,
    link: "주거지원 정책",
    region: true,
  },
  {
    id: "support",
    stage: "입주 전후",
    title: "주거지원 신청 서류 준비",
    description: "지역별 공고와 필요 서류를 함께 확인해요.",
    due: 7,
    link: "주거지원 정책",
    region: true,
  },
];

// 이사 체크리스트 탭: 저장값은 예전 그대로("입주 전후") 두고 화면에는 "입주 후"로 보여 줍니다.
const checklistStages = [
  ["계약 전", "계약 전"],
  ["계약 시", "계약 시"],
  ["이사 준비", "이사 준비"],
  ["입주 전후", "입주 후"],
];
// 고른 집이 있으면 이사여정의 입주 후 할 일('전입신고와 확정일자 확인')이 같은 일을 다루므로 기본 '전입신고' 항목은 숨깁니다.
const journeyDuplicateIds = new Set(["movein"]);

const CHECKLIST_CACHE_KEY = "housingMoveChecklist";
let lastChecklistSave = Promise.resolve();

function loadCachedChecklist() {
  try {
    return JSON.parse(window.localStorage.getItem(CHECKLIST_CACHE_KEY)) ?? checklistSeed;
  } catch {
    return checklistSeed;
  }
}

function cacheChecklist(items) {
  try {
    window.localStorage.setItem(CHECKLIST_CACHE_KEY, JSON.stringify(items));
  } catch {
    // 브라우저 저장소를 쓸 수 없어도 서버 저장은 계속합니다.
  }
}

// journey를 주면(마이페이지 '이사 체크리스트') 고른 집의 이사 준비·입주 후 할 일을 같은 목록에 함께 보여 줍니다.
// 그 할 일은 집마다 이사 계획(plan)에 저장되므로 체크도 journey.onToggle로 이사 계획에 기록합니다.
function MoveChecklist({ conditionDraft, onOpenTab, journey = null, initialStage = "계약 전" }) {
  const [stage, setStage] = useState(initialStage);
  const [items, setItems] = useState(loadCachedChecklist);
  // 로그인하면 브라우저 캐시가 비워지므로 서버 기록을 먼저 불러옵니다.
  // 불러오기 전이나 실패했을 때 고치면 기본 목록이 서버 기록을 덮어쓰므로, "ready"가 될 때까지 수정을 막습니다.
  const [loadStatus, setLoadStatus] = useState("loading");
  const [loadAttempt, setLoadAttempt] = useState(0);
  useEffect(() => {
    let cancelled = false;
    setLoadStatus("loading");
    // 방금 고친 내용을 저장하는 중이면 끝난 뒤에 불러와 예전 값으로 되돌아가지 않게 합니다.
    lastChecklistSave
      .then(() => loadUserState("moveChecklist"))
      .then((value) => {
        if (cancelled) return;
        if (Array.isArray(value)) {
          setItems(value);
          cacheChecklist(value);
        }
        setLoadStatus("ready");
      })
      .catch(() => {
        if (!cancelled) setLoadStatus("error");
      });
    return () => {
      cancelled = true;
    };
  }, [loadAttempt]);
  const locked = loadStatus !== "ready";
  const updateItems = (update) => {
    if (locked) return;
    const next = update(items);
    setItems(next);
    cacheChecklist(next);
    lastChecklistSave = saveUserState("moveChecklist", next).catch(() => undefined);
  };
  const [memoTarget, setMemoTarget] = useState(null);
  const home = journey?.home;
  const ownItems = home ? items.filter((item) => !journeyDuplicateIds.has(item.id)) : items;
  const journeyItems = home
    ? checklistStages.flatMap(([key]) => (journey.stages[key] ?? []).map((task) => ({
      id: `journey:${task}`,
      stage: key,
      title: task,
      description: `선택한 집 · ${home.title}`,
      done: journey.checked.includes(task),
      fromJourney: true,
    })))
    : [];
  const allItems = [...journeyItems, ...ownItems];
  const visible = allItems.filter((item) => item.stage === stage);
  const completeCount = allItems.filter((item) => item.done).length;
  const totalCount = allItems.length;
  const stageCount = (key) => {
    const list = allItems.filter((item) => item.stage === key);
    return `${list.filter((item) => item.done).length}/${list.length}`;
  };
  // 고른 집이 없을 때는 이사 준비·입주 후 탭에 '집 고르기' 안내를 함께 둡니다.
  const showGuide = journey && !home && (stage === "이사 준비" || stage === "입주 전후");
  const toggle = (id) => {
    const journeyItem = journeyItems.find((item) => item.id === id);
    if (journeyItem) {
      journey.onToggle(journeyItem.title);
      return;
    }
    updateItems((current) => current.map((item) => (item.id === id ? { ...item, done: !item.done } : item)));
  };
  const saveMemo = (memo) => {
    const text = memo.trim();
    if (memoTarget.id === "add") {
      if (!text) return;
      updateItems((current) => [
        ...current,
        {
          id: `custom-${Date.now()}`,
          stage,
          title: text,
          description: "직접 추가한 항목",
          due: null,
          link: null,
          region: false,
        },
      ]);
      return;
    }
    updateItems((current) => current.map((item) => (item.id === memoTarget.id ? { ...item, memo: text } : item)));
  };
  const addItem = () =>
    setMemoTarget({ id: "add", title: "새 체크리스트 항목", memo: "" });
  const removeCustomItem = (id) => updateItems((current) => current.filter((item) => item.id !== id));
  return (
    <section className="move-checklist">
      <main className="move-checklist-main">
        <header className="checklist-head">
          <div>
            {/* 마이페이지 '이사 체크리스트' 화면은 페이지 제목이 같으므로 안쪽 제목을 숨깁니다. */}
            {!journey && <h2>이사 체크리스트</h2>}
            <p>계약부터 입주 후까지 할 일을 순서대로 확인하세요.</p>
          </div>
          <button type="button" className="checklist-add" onClick={addItem} disabled={locked}>
            <FaPlus aria-hidden="true" />
            항목 추가
          </button>
        </header>
        {loadStatus === "error" && (
          <p className="checklist-load-error" role="alert">
            저장된 체크리스트를 불러오지 못했어요. 기록이 지워지지 않도록 수정을 잠시 막아 두었어요.
            <button type="button" className="my-btn-own" onClick={() => setLoadAttempt((count) => count + 1)}>다시 불러오기</button>
          </p>
        )}
        <div className="checklist-progress">
          <div>
            <span>
              {completeCount} / {totalCount} 완료
            </span>
            <span>{totalCount ? Math.round((completeCount / totalCount) * 100) : 0}%</span>
          </div>
          <i>
            <em style={{ width: `${totalCount ? (completeCount / totalCount) * 100 : 0}%` }} />
          </i>
        </div>
        <div className="checklist-tabs">
          {checklistStages.map(([key, label]) => (
            <button
              type="button"
              key={key}
              className={stage === key ? "active" : ""}
              aria-pressed={stage === key}
              onClick={() => setStage(key)}
            >
              {label}
              <span className="checklist-tab-count">{stageCount(key)}</span>
            </button>
          ))}
        </div>
        {showGuide && journey.emptyGuide}
        {totalCount > 0 && completeCount === totalCount ? (
          <div className="checklist-complete">모두 완료했어요</div>
        ) : visible.length ? (
          <div className="checklist-list">
            {visible.map((item) => (
              <article
                className={`checklist-item ${item.done ? "done" : ""}${item.fromJourney ? " from-journey" : ""}`}
                key={item.id}
              >
                <input
                  type="checkbox"
                  checked={Boolean(item.done)}
                  disabled={locked && !item.fromJourney}
                  onChange={() => toggle(item.id)}
                  aria-label={`${item.title} 완료`}
                />
                <div>
                  <h3>{item.title}</h3>
                  <p>{item.description}</p>
                  <div className="checklist-meta">
                    {item.link === "계약서 분석 내역" && (
                      <button
                        type="button"
                        className="checklist-link-chip my-btn-own"
                        onClick={() => onOpenTab("documents")}
                      >
                        <FaFileAlt aria-hidden="true" />
                        계약서 분석 내역
                        <FaChevronRight aria-hidden="true" />
                      </button>
                    )}
                    {item.link === "주거지원 정책" && (
                      <a className="checklist-link-chip my-btn-own" href={links.policy} target="_blank" rel="noreferrer">
                        <FaLandmark aria-hidden="true" />
                        주거지원 정책
                        <FaExternalLinkAlt aria-hidden="true" />
                      </a>
                    )}
                    {item.region && (
                      <span className="checklist-region">
                        이사 지역에 따라 달라져요
                      </span>
                    )}
                    {item.memo && <span>{item.memo}</span>}
                  </div>
                </div>
                {item.due && (
                  <span
                    className={`checklist-due ${item.due <= 3 ? "warn" : ""}`}
                  >
                    D-{item.due}
                  </span>
                )}
                {/* 고른 집의 할 일은 이사 계획에 저장되는 고정 항목이라 메모·삭제 버튼을 두지 않습니다. */}
                {!item.fromJourney && <button
                  type="button"
                  disabled={locked}
                  className={`checklist-memo my-btn-own ${item.id.startsWith("custom-") ? "delete" : ""}`}
                  onClick={() =>
                    item.id.startsWith("custom-")
                      ? removeCustomItem(item.id)
                      : setMemoTarget(item)
                  }
                  aria-label={
                    item.id.startsWith("custom-")
                      ? `${item.title} 삭제`
                      : `${item.title} 메모`
                  }
                >
                  {item.id.startsWith("custom-") ? <FaTrashAlt aria-hidden="true" /> : <FaPen aria-hidden="true" />}
                </button>}
              </article>
            ))}
          </div>
        ) : (
          <div className="checklist-empty">이 단계에 등록된 항목이 없어요. '항목 추가'로 직접 할 일을 넣을 수 있어요.</div>
        )}
        {journey && stage === "이사 준비" && journey.quoteLink}
      </main>
      <aside className="checklist-aside">
        <section className="checklist-aside-card">
          <h3>지원 정책 신청 준비</h3>
          <ul className="checklist-policy-list">
            <li>
              <b>청년 월세 지원</b>
              <span>서류 확인 전</span>
            </li>
            <li>
              <b>LH·SH 청약</b>
              <span>공고 확인 필요</span>
            </li>
            <li>
              <b>지역 청년 이사 지원</b>
              <span>지역별 상이</span>
            </li>
          </ul>
          <a href={links.policy} target="_blank" rel="noreferrer">
            공식 신청 창구로 이동
          </a>
        </section>
        <section className="checklist-aside-card">
          <h3>지역 변경 안내</h3>
          <p>
            {conditionDraft.currentResidence}에서 {conditionDraft.desiredArea}로
            이사 준비 중이에요. 전입신고와 지역 정책 항목은 이사 지역에 따라
            자동으로 달라질 수 있어요.
          </p>
        </section>
      </aside>
      {memoTarget && (
        <div className="checklist-memo-modal">
          <form
            className="checklist-memo-form"
            onSubmit={(event) => {
              event.preventDefault();
              saveMemo(new FormData(event.currentTarget).get("memo"));
              setMemoTarget(null);
            }}
          >
            <h3>
              {memoTarget.id === "add"
                ? "새 체크리스트 항목"
                : `${memoTarget.title} 메모`}
            </h3>
            <textarea
              name="memo"
              defaultValue={memoTarget.memo ?? ""}
              placeholder={
                memoTarget.id === "add"
                  ? "추가할 할 일을 입력해 주세요."
                  : "메모를 입력해 주세요."
              }
              maxLength="80"
            />
            <div>
              <button type="button" onClick={() => setMemoTarget(null)}>
                취소
              </button>
              <button type="submit">저장</button>
            </div>
          </form>
        </div>
      )}
    </section>
  );
}

const accountGuides = {
  "/privacy": {
    title: "개인정보 처리방침",
    body: "닉네임, 이사 조건, 관심 지역처럼 서비스 제공에 필요한 정보만 목적에 맞게 사용합니다. 계정 정보 탭에서 저장한 정보는 언제든 수정할 수 있어요.",
  },
  "/ai-guide": {
    title: "AI 사용 안내",
    body: "추천과 안내는 입력한 조건 및 공개 데이터를 바탕으로 한 참고 정보입니다. 계약, 정책 신청, 법률 판단은 공인중개사·기관·전문가의 최종 확인이 필요합니다.",
  },
  "/data-sources": {
    title: "데이터 출처·공공누리 표기",
    body: "지역 시세와 정책 안내에는 공공데이터 및 서비스 내 데모 데이터를 함께 사용합니다. 실제 신청과 계약 전에는 각 기관의 최신 공고와 원본 정보를 확인해 주세요.",
  },
};

function AccountGuideModal() {
  const [guide, setGuide] = useState(null);

  useEffect(() => {
    const openGuide = (event) => {
      const link =
        event.target instanceof Element
          ? event.target.closest(".account-links a")
          : null;
      const nextGuide = link && accountGuides[link.getAttribute("href")];
      if (!nextGuide) return;
      event.preventDefault();
      setGuide(nextGuide);
    };
    document.addEventListener("click", openGuide);
    return () => document.removeEventListener("click", openGuide);
  }, []);

  if (!guide) return null;
  return (
    <div className="account-modal-backdrop" role="presentation">
      <section
        className="account-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="account-guide-title"
      >
        <h3 id="account-guide-title">{guide.title}</h3>
        <p>{guide.body}</p>
        <div className="account-modal-actions">
          <button type="button" onClick={() => setGuide(null)}>
            확인
          </button>
        </div>
      </section>
    </div>
  );
}

function AccountSettings({ profile, setProfile, onNotify }) {
  const [tab, setTab] = useState("basic");
  const [passwords, setPasswords] = useState({
    current: "",
    next: "",
    confirm: "",
  });
  const [deleteEmail, setDeleteEmail] = useState("");
  const [deleteOpen, setDeleteOpen] = useState(false);
  const passwordError =
    passwords.next && passwords.next !== passwords.confirm
      ? "새 비밀번호가 일치하지 않아요."
      : "";
  const saveProfile = () => {
    window.sessionStorage.setItem(
      "housingUserProfile",
      JSON.stringify(profile),
    );
    saveUserState("profile", profile).catch(() => undefined);
    onNotify("기본 정보를 저장했습니다.");
  };
  const savePassword = async () => {
    if (!passwords.current || passwords.next.length < 8 || passwordError)
      return;
    const result = await changePassword({ currentPassword: passwords.current, newPassword: passwords.next });
    if (!result.ok) {
      onNotify(result.message);
      return;
    }
    setPasswords({ current: "", next: "", confirm: "" });
    onNotify("비밀번호를 변경했습니다.");
  };
  const deleteMyData = async () => {
    const result = await clearMyData(deleteEmail);
    if (!result.ok) {
      onNotify(result.message);
      return;
    }
    setDeleteOpen(false);
    setDeleteEmail("");
    // 화면 곳곳의 캐시까지 비우고 서버의 빈 상태로 다시 불러옵니다.
    clearUserLocalData();
    window.sessionStorage.setItem("housingUserProfile", JSON.stringify({ ...profile }));
    window.location.reload();
  };
  return (
    <section className="account-settings">
      <nav className="account-tabs" aria-label="계정 정보 탭">
        {[
          ["basic", "기본 정보"],
          ["security", "보안"],
          ["privacy", "동의·개인정보"],
        ].map(([key, label]) => (
          <button
            type="button"
            className={tab === key ? "active" : ""}
            key={key}
            onClick={() => setTab(key)}
          >
            {label}
          </button>
        ))}
      </nav>
      {tab === "basic" && (
        <section className="account-settings-card">
          <h2>기본 정보</h2>
          <p>서비스에서 사용할 기본 정보를 관리합니다.</p>
          <div className="account-form">
            <label className="account-field">
              닉네임
              <input
                value={profile.name}
                onChange={(event) =>
                  setProfile((value) => ({
                    ...value,
                    name: event.target.value,
                  }))
                }
              />
            </label>
            <label className="account-field">
              이메일 <small>로그인 계정은 변경할 수 없어요.</small>
              <input value={profile.email} readOnly />
            </label>
            <label className="account-field">
              월 소득 (만원)
              <input
                type="number"
                min="0"
                value={profile.income}
                onChange={(event) =>
                  setProfile((value) => ({
                    ...value,
                    income: event.target.value,
                  }))
                }
              />
            </label>
            <button
              className="account-save"
              type="button"
              onClick={saveProfile}
            >
              저장
            </button>
          </div>
        </section>
      )}
      {tab === "security" && (
        <section className="account-settings-card">
          <h2>보안</h2>
          <p>비밀번호는 8자 이상으로 입력해 주세요.</p>
          <div className="account-form">
            <label className="account-field">
              현재 비밀번호
              <input
                type="password"
                value={passwords.current}
                onChange={(event) =>
                  setPasswords((value) => ({
                    ...value,
                    current: event.target.value,
                  }))
                }
              />
            </label>
            <label className="account-field">
              새 비밀번호
              <input
                type="password"
                value={passwords.next}
                onChange={(event) =>
                  setPasswords((value) => ({
                    ...value,
                    next: event.target.value,
                  }))
                }
              />
            </label>
            <label className="account-field">
              새 비밀번호 확인
              <input
                type="password"
                value={passwords.confirm}
                onChange={(event) =>
                  setPasswords((value) => ({
                    ...value,
                    confirm: event.target.value,
                  }))
                }
              />
              {passwordError && (
                <span className="account-password-error">{passwordError}</span>
              )}
            </label>
            <button
              className="account-save"
              type="button"
              disabled={
                !passwords.current ||
                passwords.next.length < 8 ||
                Boolean(passwordError)
              }
              onClick={savePassword}
            >
              비밀번호 변경
            </button>
          </div>
          <h3 style={{ margin: "27px 0 12px", fontSize: 15 }}>
            최근 로그인 기록
          </h3>
          <div className="login-history">
            <div>
              <b>Chrome · Windows</b>
              <small>오늘 14:20 · 현재 세션</small>
            </div>
            <div>
              <b>Safari · iPhone</b>
              <small>어제 09:12</small>
            </div>
            <div>
              <b>Chrome · Windows</b>
              <small>2026.11.18 19:40</small>
            </div>
          </div>
        </section>
      )}
      {tab === "privacy" && (
        <>
          <section className="account-settings-card">
            <h2>동의·개인정보</h2>
            <p>선택 동의는 언제든 변경할 수 있습니다.</p>
            <div className="consent-list">
              <div className="consent-row">
                <div>
                  <b>서비스 이용 필수 동의</b>
                  <small>서비스 제공을 위해 필요한 동의</small>
                </div>
                <input
                  className="consent-switch"
                  type="checkbox"
                  checked
                  readOnly
                />
              </div>
              <div className="consent-row">
                <div>
                  <b>맞춤 정책·매물 알림</b>
                  <small>동의일시 2026.11.23 14:20</small>
                </div>
                <input
                  className="consent-switch"
                  type="checkbox"
                  defaultChecked
                />
              </div>
              <div className="consent-row">
                <div>
                  <b>서비스 개선을 위한 선택 동의</b>
                  <small>동의일시 미동의</small>
                </div>
                <input className="consent-switch" type="checkbox" />
              </div>
            </div>
            <h3 style={{ margin: "22px 0 10px", fontSize: 15 }}>
              데이터 보관 안내
            </h3>
            <table className="retention-table">
              <tbody>
                <tr>
                  <th>미사용 문서</th>
                  <td>업로드 후 90일</td>
                </tr>
                <tr>
                  <th>AI 설명 기록</th>
                  <td>생성 후 180일</td>
                </tr>
                <tr>
                  <th>탈퇴 계정 데이터</th>
                  <td>탈퇴 후 30일 내 완전 삭제</td>
                </tr>
              </tbody>
            </table>
            <div className="account-links">
              <a href="/privacy" target="_blank" rel="noreferrer">
                개인정보 처리방침
              </a>
              <a href="/ai-guide" target="_blank" rel="noreferrer">
                AI 사용 안내
              </a>
              <a href="/data-sources" target="_blank" rel="noreferrer">
                데이터 출처·공공누리 표기
              </a>
            </div>
          </section>
          <section className="account-settings-card account-danger">
            <h2>위험 영역</h2>
            <p>
              내 데이터 전체 삭제는 되돌릴 수 없어요. 계정은 남고 저장된
              데이터와 업로드한 계약서 파일이 삭제됩니다.
            </p>
            <button
              className="account-delete"
              type="button"
              onClick={() => setDeleteOpen(true)}
            >
              내 데이터 전체 삭제
            </button>
          </section>
        </>
      )}
      {deleteOpen && (
        <div className="account-modal-backdrop">
          <section className="account-modal" role="dialog" aria-modal="true">
            <h3>내 데이터를 삭제할까요?</h3>
            <p>
              저장된 조건, 관심 목록, 체크리스트, 비교 기록이 삭제됩니다. 되돌릴
              수 없어요.
            </p>
            <input
              value={deleteEmail}
              onChange={(event) => setDeleteEmail(event.target.value)}
              placeholder={profile.email}
              aria-label="이메일 확인"
            />
            <div className="account-modal-actions">
              <button
                type="button"
                onClick={() => {
                  setDeleteOpen(false);
                  setDeleteEmail("");
                }}
              >
                취소
              </button>
              <button
                className="danger"
                type="button"
                disabled={deleteEmail !== profile.email}
                onClick={deleteMyData}
              >
                삭제
              </button>
            </div>
          </section>
        </div>
      )}
    </section>
  );
}

function MaruAssistant({ plan, userName, onOpenTab, onOpenJourney, onNavigate, onUpdatePlan, compact = false }) {
  // null이면 닫힘, { initialEditor }가 있으면 그 일정의 입력 모달까지 함께 엽니다.
  const [calendar, setCalendar] = useState(null);
  const area = plan?.area;
  const region = area ? `${area.city} ${area.name}` : "";
  const group = plan?.regions?.[region];
  const home = group?.homes?.find(item => item.id === group.selectedId);
  // 고른 집의 이사 준비·입주 후 할 일입니다. 이사 체크리스트와 같은 데이터(plan.regions[지역].progress[집])를 씁니다.
  const prepTasks = home ? [[4, "이사 준비", "moving"], [5, "입주 후", "move-in"]].flatMap(([stage, label, section]) =>
    journeyTasks[stage].map(task => ({ task, label, section }))) : [];
  const doneTasks = (home && group?.progress?.[home.id]) || [];
  const pending = prepTasks.filter(item => !doneTasks.includes(item.task));
  const doneCount = prepTasks.length - pending.length;
  // 동그라미를 누르면 마루 홈에서 바로 완료로 표시합니다.
  const completeTask = task => onUpdatePlan?.(current => {
    const saved = current.regions?.[region];
    if (!saved || !home) return current;
    const list = saved.progress?.[home.id] ?? [];
    if (list.includes(task)) return current;
    return { ...current, regions: { ...current.regions, [region]: { ...saved, progress: { ...(saved.progress ?? {}), [home.id]: [...list, task] } } } };
  });
  const today = new Date().toLocaleDateString("sv-SE");
  // 다가오는 일정은 사용자가 일정 관리 캘린더에서 직접 입력한 일정(plan.schedules)으로 보여줍니다.
  const schedules = Array.isArray(plan?.schedules) ? plan.schedules : [];
  // 여러 날 일정은 마지막 날이 지나기 전까지 다가오는 일정에 남깁니다.
  const upcoming = sortSchedules(schedules.filter(item => scheduleEnd(item) >= today));
  return <section className="maru-management" aria-label="개인비서 마루">
    <header><img src={maruImage} alt="개인비서 마루" /><div><h2>{userName || "회원"}님, 마루와 주거 관리를 이어가요.</h2><p>{home ? `${region} · ${home.title}` : region || "아직 선택한 주거지가 없어요."}</p></div></header>
    <div className="maru-management-columns">
      {/* 왼쪽 칼럼: 오른쪽 일정 보드가 길어도 빈 공간이 생기지 않게 바로가기와 준비 항목을 함께 쌓습니다. */}
      <div className="maru-main-column">
        <section className="maru-journey"><h3>현재 이사여정</h3><p>{home ? "희망 주거지 선택됨 · 정책과 계약을 확인하세요." : area ? "추천 지역 저장됨 · 주거지를 비교해 보세요." : "주거 조건에 맞는 동네부터 찾아보세요."}</p>
          {/* 주 동작(이어가기)은 진하게, 보조 동작(일정 확인)은 연하게 나눠 무엇을 먼저 누를지 보이게 합니다. */}
          <div className="maru-cta-row">
            <button type="button" className="maru-cta primary" onClick={() => onOpenJourney(home ? 6 : area ? 2 : 1)}>이사여정 이어가기<FaArrowRight aria-hidden="true" /></button>
            <button type="button" className="maru-cta" onClick={() => onOpenTab("journey-dashboard")}><FaCalendarCheck aria-hidden="true" />일정·미완료 항목 확인</button>
          </div>
        </section>
        <nav className="maru-shortcuts" aria-label="주거 관리 바로가기">
          {[
            ["favorites", "관심 주거지", FaHeart],
            ["policies", "관심 정책", FaBookmark],
            ["documents", "계약 분석 내역", FaFileAlt],
          ].map(([tab, label, Icon]) => (
            <button key={tab} type="button" className="maru-shortcut" onClick={() => onOpenTab(tab)}>
              <span className="maru-shortcut-icon" aria-hidden="true"><Icon /></span>
              <span className="maru-shortcut-label">{label}</span>
              <FaChevronRight className="maru-shortcut-arrow" aria-hidden="true" />
            </button>
          ))}
        </nav>
        <section className="maru-pending">
          <div className="maru-pending-head">
            <h3>오늘 확인할 준비 항목</h3>
            {home && <span className={`maru-pending-count${pending.length ? "" : " done"}`}>{pending.length ? `미완료 ${pending.length}개` : "모두 완료"}</span>}
          </div>
          {home ? <>
            <div className="maru-pending-progress" role="progressbar" aria-label="준비 항목 진행률" aria-valuemin={0} aria-valuemax={prepTasks.length} aria-valuenow={doneCount}>
              <i style={{ width: `${prepTasks.length ? (doneCount / prepTasks.length) * 100 : 0}%` }} />
            </div>
            <p className="maru-pending-meta">{doneCount}/{prepTasks.length} 완료 · {home.title}</p>
            {pending.length ? <ul className="maru-pending-list">
              {pending.slice(0, 3).map(item => <li key={item.task}>
                <button type="button" className="maru-pending-check my-btn-own" aria-label={`${item.task} 완료로 표시`} onClick={() => completeTask(item.task)}><FaCheck aria-hidden="true" /></button>
                <button type="button" className="maru-pending-item my-btn-own" onClick={() => onOpenTab(item.section)}>
                  <span className="maru-pending-tag">{item.label}</span>
                  <span className="maru-pending-text">{item.task}</span>
                  <FaChevronRight aria-hidden="true" />
                </button>
              </li>)}
            </ul> : <div className="maru-pending-empty done"><span aria-hidden="true"><FaCheckCircle /></span><p>저장된 준비 항목을 모두 확인했어요.</p></div>}
            <button type="button" className="maru-pending-more my-btn-own" onClick={() => onOpenTab(pending[0]?.section ?? "checklist")}>
              {pending.length > 3 ? `나머지 ${pending.length - 3}개는 체크리스트에서 보기` : "이사 체크리스트 열기"}
              <FaChevronRight aria-hidden="true" />
            </button>
          </> : <div className="maru-pending-empty"><span aria-hidden="true"><FaClipboardList /></span><p>주거지를 선택하면 그 집의 이사 준비·입주 후 할 일이 여기에 모여요.</p></div>}
        </section>
      </div>
      <section className="maru-upcoming">
        {/* 제목·안내 문구 옆에 캘린더 버튼을 두고, 그 아래로 일정 보드를 붙입니다. */}
        <div className="maru-upcoming-head">
          <div>
            <h3>다가오는 일정</h3>
            <p>{upcoming.length ? `일정 ${upcoming.length}개가 있어요.` : "등록된 일정이 없어요."}</p>
          </div>
          <button type="button" className="maru-calendar-button" aria-haspopup="dialog" onClick={() => setCalendar({})}><span aria-hidden="true">📅</span>캘린더</button>
        </div>
        {/* 일정이 없어도 보드를 두고, 일정이 생기면 같은 보드 위에 날짜별 목록을 띄웁니다. */}
        <div className={`maru-schedule-board${upcoming.length ? "" : " empty"}`}>
          {upcoming.length
            ? <ScheduleGroups items={upcoming} onSelect={item => setCalendar({ initialEditor: { date: item.date, id: item.id } })} />
            : <>
              <div className="maru-schedule-empty">
                <span className="maru-schedule-empty-icon" aria-hidden="true"><FaCalendarAlt /></span>
                <strong>아직 등록된 일정이 없어요</strong>
                <p>이삿짐 견적, 전입신고처럼 챙길 일을 날짜별로 모아 보세요.</p>
                <button type="button" className="maru-schedule-add" aria-haspopup="dialog"
                  onClick={() => setCalendar({ initialEditor: { date: today, id: null } })}>+ 첫 일정 추가</button>
              </div>
            </>}
        </div>
      </section>
    </div>
    {!compact && <>
      {/* 마루 대화는 아직 연결 전이라 입력칸 대신 '준비 중' 안내만 작게 둡니다. 알림은 상단 종 아이콘과 알림 설정 탭에서 봅니다. */}
      <section className="maru-ask-soon" aria-label="마루에게 물어보기">
        <span className="maru-ask-soon-icon" aria-hidden="true"><FaCommentDots /></span>
        <div>
          <strong>마루에게 물어보기 <span className="maru-ask-soon-badge">준비 중</span></strong>
          <p>이사 준비, 정책 신청, 계약 확인처럼 궁금한 점을 곧 마루에게 바로 물어볼 수 있어요.</p>
        </div>
      </section>
    </>}
    {compact && <button type="button" onClick={() => onOpenTab("maru")}>개인비서 마루 열기</button>}
    {calendar && <ScheduleCalendarModal schedules={schedules} initialEditor={calendar.initialEditor} onClose={() => setCalendar(null)}
      onChange={update => onUpdatePlan?.(current => withSchedules(current, update))} />}
  </section>;
}

function MyPage({
  active,
  onSectionChange,
  onNavigate,
  onCompareRegions,
  onOpenRegionSearch,
  onEditCondition,
  onNotify,
  journeyPlan,
  journeyPanel,
  onOpenJourney,
  onUpdateJourney,
  authUser,
}) {
  // 이사 조건은 온보딩과 같은 저장소(conditionsStore)를 쓴다. 수정 화면에서 돌아오면 다시 마운트되며 새로 읽는다.
  const [moveConditions] = useState(loadMoveConditions);
  const checklistPlaces = {
    currentResidence:
      formatRegionShort(moveConditions?.region) || "현재 거주지",
    desiredArea: moveConditions?.targetRegions.length
      ? moveConditions.targetRegions.map(formatRegionShort).join(", ")
      : "희망 지역",
  };
  const [userProfile, setUserProfile] = useState(loadUserProfile);
  useEffect(() => {
    loadUserState("profile")
      .then((value) => {
        if (value && typeof value === "object" && !Array.isArray(value)) {
          setUserProfile((current) => ({ ...current, ...value }));
        }
      })
      .catch(() => undefined);
  }, []);
  const section = sectionAliases[active] ?? active;
  const inMaru = maruSectionIds.has(section);
  const sideActive = inMaru ? "maru" : section;
  const current = menus.find(([id]) => id === sideActive) ?? menus[0];
  const go = onSectionChange;
  const maruPanel = () => {
    if (section === "alerts") return <NotificationsPage embedded />;
    return <MaruAssistant plan={journeyPlan} userName={authUser?.nickname} onOpenTab={go} onOpenJourney={onOpenJourney} onNavigate={onNavigate} onUpdatePlan={onUpdateJourney} />;
  };
  const panel = () => {
    if (inMaru) return <MaruHub active={section} onSelect={go}>{maruPanel()}</MaruHub>;
    if (active === "dashboard")
      return (
        <>
        <Dashboard
          onNavigate={onNavigate}
          onOpenTab={go}
          onCompareRegions={onCompareRegions}
          onOpenRegionSearch={onOpenRegionSearch}
          userName={authUser?.nickname || "회원"}
          plan={journeyPlan}
          onOpenJourney={onOpenJourney}
        />
        </>
      );
    if (active === "conditions")
      return (
        <ConditionsDashboard
          conditions={moveConditions}
          userProfile={userProfile}
          onEdit={onEditCondition}
          onNavigate={onNavigate}
        />
      );
    if (active === "favorites")
      return <FavoriteRegions onNavigate={onNavigate} />;
    if (active === "policies") return <SavedPolicies onNavigate={onNavigate} />;
    if (active === "history") return <CompareHistory onNavigate={onNavigate} />;
    if (active === "documents")
      return <ContractsPage embedded onNavigate={onNavigate} />;
    if (section === "journey-dashboard") return journeyPanel(0);
    if (section === "checklist") {
      const initialStage = checklistStageBySection[active] ?? "계약 전";
      return journeyPanel(4, (journey) => (
        <MoveChecklist key={initialStage} conditionDraft={checklistPlaces} onOpenTab={go} journey={journey} initialStage={initialStage} />
      ));
    }
    if (active === "account")
      return (
        <>
          <AccountSettings
            profile={userProfile}
            setProfile={setUserProfile}
            onNotify={onNotify}
          />
          <AccountGuideModal />
        </>
      );
    return <section className="my-panel"><h2>메뉴를 찾을 수 없습니다.</h2><button type="button" onClick={() => go("dashboard")}>내 대시보드로 이동</button></section>;
  };
  return (
    <section className="my-page">
      <style>{`.my-stats{display:grid;grid-template-columns:repeat(4,1fr);gap:12px;margin:16px 0}.my-stats button,.my-panel{border:1px solid #e4e3e0;border-radius:14px;background:var(--surface-card)}.my-stats button{padding:16px;text-align:left}.my-stats i{color:#2a2826;font-style:normal}.my-stats span,.my-stats b{display:block;margin-top:6px}.my-stats span,.my-panel p{color:#6a6762;font-size:12px}.my-stats b{font-size:19px}.my-panel{padding:25px}.my-panel h2{margin:0;font-size:21px}.my-panel p{margin:8px 0 18px}.my-panel dl{margin:0}.my-panel dl div,.my-list,.my-switch{display:flex;justify-content:space-between;gap:15px;align-items:center;padding:14px 0;border-top:1px solid #e4e3e0}.my-panel dl div:first-child,.my-list:first-of-type{border-top:0}.my-panel dt{color:#6a6762;font-size:13px}.my-panel dd{margin:0;font-weight:800;font-size:13px}.my-primary,.my-list button,.my-next button{padding:11px 14px;border:0;border-radius:8px;background:#2a2826;color:#fff;font-weight:900}.my-list i{color:#2a2826;font-style:normal}.my-list div{flex:1}.my-list b,.my-list span,.my-next b,.my-next span{display:block}.my-list span,.my-next span{margin-top:4px;color:#6a6762;font-size:12px}.my-check{display:block;padding:13px 0;border-top:1px solid #e4e3e0;font-size:14px;font-weight:800}.my-check input{margin-right:10px;accent-color:#2a2826}.my-switch input{accent-color:#2a2826}.my-field{display:grid;gap:7px;margin:13px 0;font-size:13px;font-weight:800}.my-field input{padding:11px;border:1px solid #e4e3e0;border-radius:8px}.my-progress{display:grid;grid-template-columns:repeat(4,1fr);gap:8px;margin:25px 0}.my-progress span{padding:10px;border-radius:8px;background:#f6f5f4;color:#6a6762;text-align:center;font-size:12px;font-weight:800}.my-progress .active{background:#e9e8e5;color:#2a2826}.my-next{display:flex;justify-content:space-between;align-items:center;gap:16px;padding:16px;border-radius:10px;background:#f1f1ef}.my-condition-head{display:flex;justify-content:space-between;gap:14px;align-items:start}.my-condition-head .my-primary{flex:none}.my-condition-edit{display:grid;grid-template-columns:1fr 1fr;gap:13px;margin-top:18px}.my-condition-edit label{display:grid;gap:6px;color:#4a4845;font-size:12px;font-weight:800}.my-condition-edit input,.my-condition-edit select{box-sizing:border-box;width:100%;padding:10px;border:1px solid #e4e3e0;border-radius:8px;color:#232220}.my-condition-edit .my-primary{grid-column:1/-1;justify-self:end}.my-condition-link{margin-top:18px;border:0;background:transparent;color:#2a2826;font-size:12px;font-weight:900}@media(max-width:760px){.my-stats{grid-template-columns:1fr 1fr}.my-progress{grid-template-columns:1fr 1fr}.my-next{display:block}.my-next button{margin-top:14px;width:100%}.my-condition-edit{grid-template-columns:1fr}.my-condition-edit .my-primary{width:100%}}`}</style>
      <MySidebar active={sideActive} onSelect={go} userName={authUser?.nickname} />
      <main className="my-content">
        <PageHeader title={current[1]} />
        {panel()}
      </main>
    </section>
  );
}

export default MyPage;
