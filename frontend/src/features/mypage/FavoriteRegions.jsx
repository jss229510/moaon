// 마이페이지 "관심 목록" 화면입니다.
import React, { useEffect, useState } from "react";
import { FaHeart } from "react-icons/fa";
import MyEmptyState from "./MyEmptyState";
import { ChangeText, changeClass, formatViewedAt } from "./marketDisplay";
import { links } from "../../links";
import { loadFavoriteRegionNames, loadRecentRegions, toggleFavoriteRegion } from "../../utils/recentRegionsStore";
import { fetchMarketPrices, findMarketRegion, formatPrice } from "../../utils/marketPrices";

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

export default function FavoriteRegions({ onNavigate }) {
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
