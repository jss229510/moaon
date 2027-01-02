// 마이페이지 "내 대시보드" 화면입니다.
import React, { useEffect, useState } from "react";
import { FaMapMarkerAlt } from "react-icons/fa";
import FilterBar, { dealTypes, roomTypes } from "./FilterBar";
import DashboardOverview from "./DashboardOverview";
import TrendChart from "../../components/TrendChart";
import MyEmptyState from "./MyEmptyState";
import { menuLabel } from "./MySidebar";
import { ChangeText, PriceText, changeClass, formatViewedAt } from "./marketDisplay";
import { loadFavoriteRegionNames, loadRecentRegions, subscribeRecentRegions, toggleFavoriteRegion } from "../../utils/recentRegionsStore";
import { fetchMarketPrices, findMarketRegion } from "../../utils/marketPrices";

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

export default function Dashboard({ onNavigate, onOpenTab, onCompareRegions, onOpenRegionSearch, userName, plan, onOpenJourney }) {
  const [filters, setFilters] = useState({ room: "원룸", deal: "월세" });
  const [regionFilter, setRegionFilter] = useState("전체");
  const [selected, setSelected] = useState([]);
  const [favorites, setFavorites] = useState(loadFavoriteRegionNames);
  const [notice, setNotice] = useState("");
  const [viewedRegions, setViewedRegions] = useState(loadRecentRegions);
  // 새로고침 직후에는 서버 기록이 화면보다 늦게 도착하므로, 도착하면 다시 읽습니다.
  useEffect(() => {
    const refresh = () => {
      setViewedRegions(loadRecentRegions());
      setFavorites(loadFavoriteRegionNames());
    };
    const unsubscribe = subscribeRecentRegions(refresh);
    refresh();
    return unsubscribe;
  }, []);
  const combos = marketCombos(filters);
  const markets = useMarketPriceSet(combos);
  const showType = combos.length > 1;
  const filterLabel = `${filters.room ?? "전체 방 유형"} · ${filters.deal ?? "전체 거래 유형"}`;
  const recentRegions = viewedRegions.map((region) => {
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
      <nav className="dashboard-shortcuts" aria-label="주거 관리 바로가기">
        {[[`${favorites.length}곳 저장됨`, "favorites"], ["저장한 비교 보기", "history"], ["점검 결과 보기", "documents"], ["저장한 정책 보기", "policies"]].map(([detail, tab]) => <button type="button" key={tab} onClick={() => onOpenTab(tab)}><strong>{menuLabel(tab)}</strong><span>{detail}</span></button>)}
      </nav>
    </section>
  );
}
