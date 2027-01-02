import React, { useEffect, useMemo, useRef, useState } from "react";
import { loadMoveConditions } from "../../utils/conditionsStore";
import { rentalResults } from "../../utils/loadListings";
import { apiRequest } from "../../utils/apiClient";
import { searchRegions } from "../../data/regions";
import PropertyPinMap from "../../components/PropertyPinMap";
import Skeleton from "../../components/Skeleton";
import maruImage from "../../assets/maru-beaver.png";
import { directListingCriteria, wantsDirectListings } from "./directListingCriteria";
import { routeJourney, runJourneyEffect } from "./journeyOfferClient";
import "../../pages/PropertyMapSearchPage.css";
import "./DirectListingSearch.css";

const money = value => Number.isFinite(value) ? value.toLocaleString("ko-KR") + "만 원" : "미입력";
const price = item => item.lease === "월세" ? "월세 " + money(item.rent) : "전세 " + money(item.deposit);
const regionName = r => [r.sido, r.sigungu].filter(Boolean).join(" ");
const none = [];

function Facts({ rows }) {
  return <dl className="direct-facts">{rows.map(([label, value]) =>
    <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>;
}

export default function DirectListingSearch({ request, onSelect, onRoute }) {
  const [saved] = useState(loadMoveConditions);
  const current = request;
  const [history, setHistory] = useState([]);
  const [draft, setDraft] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [items, setItems] = useState([]);
  const [status, setStatus] = useState("");
  const [loading, setLoading] = useState(false);
  const [chatError, setChatError] = useState("");
  const [sending, setSending] = useState(false);
  const [active, setActive] = useState(null);
  const chatFlight = useRef(null);
  const thread = useRef(null);
  const { region, lease, budgetManwon, depositManwon, room } = directListingCriteria(current, saved);
  const focused = items.find(item => item.id === active);
  const pins = useMemo(() => items.filter(item => Number.isFinite(item.lat) && Number.isFinite(item.lng)), [items]);
  const needsChoice = current.searchMode === "choose" || (!current.searchMode && !current.region && current.rent_manwon == null && current.deposit_manwon == null);
  const criteriaInput = useRef(null);
  const focusRequest = useMemo(() => pins.some(item => item.id === active) ? {listing: focused} : null, [pins, active, focused]);
  const summary = [region, lease, budgetManwon != null && money(budgetManwon) + " 이하", lease === "월세" && depositManwon != null && "보증금 " + money(depositManwon) + " 이하", room && room + " 선호"].filter(Boolean).join(" · ");
  const inherited = [
    !current.region && saved?.targetRegions?.length && "희망 지역",
    lease === "월세" && current.rent_manwon == null && saved?.rentBudget != null && "월세 상한",
    current.deposit_manwon == null && saved?.depositBudget != null && "보증금 상한",
    room && "선호 구조",
  ].filter(Boolean);
  useEffect(() => () => chatFlight.current?.abort(), []);
  useEffect(() => {
    if (needsChoice) { setLoading(false); return; }
    const controller = new AbortController();
    const matches = region ? searchRegions(region) : [];
    const areaQuery = matches.length === 1 ? regionName(matches[0]) : region;
    setItems([]); setActive(null);
    setLoading(true); setStatus("조건에 맞는 실거래 사례를 조회하고 있어요.");
    const query = {
      region: current.region ? areaQuery : null,
      lease: current.rent_manwon != null || /월세/.test(current.text) ? "MONTHLY" : /전세/.test(current.text) ? "JEONSE" : null,
      rent_manwon: current.rent_manwon ?? null, deposit_manwon: current.deposit_manwon ?? null,
    };
    runJourneyEffect(controller.signal, () => apiRequest("/api/my/maru/journey/listings", {
      method: "POST", body: JSON.stringify({ ...query, workflow_id: current.workflowId }), signal: controller.signal,
    }))
      .then(response => response.needs_region ? null : rentalResults(response, query))
      .then(result => {
        if (controller.signal.aborted) return;
        if (!result) {
          setStatus("어느 지역에서 찾을까요? 시·군·구나 동을 알려주세요.");
          return;
        }
        setItems(result.listings);
        setStatus(result.listings.length ? "" : result.partial ? "일부 자료만 조회됐고 일치하는 사례가 없어요." : "이 조건에 맞는 실거래 사례가 없어요.");
      }).catch(error => { if (!controller.signal.aborted) setStatus(error.message); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [current, region, attempt, needsChoice]);

  async function send(e) {
    e.preventDefault();
    const text = draft.trim();
    if (!text || chatFlight.current) return;
    const controller = new AbortController();
    chatFlight.current = controller; setSending(true); setChatError("");
    try {
      const route = await routeJourney(text, controller.signal);
      if (controller.signal.aborted) return;
      if (["policy", "contract", "moving", "move-in"].includes(route.agent) || (route.agent === "homes" && !wantsDirectListings({...route, text}))) {
        onRoute(route.agent, {...route, text}); return;
      }
      if (route.region == null && route.rent_manwon == null && route.deposit_manwon == null && !/전세|월세/.test(text)) {
        setChatError("변경할 지역이나 보증금·월세 상한을 알려주세요."); return;
      }
      setHistory(previous => [...previous, { text:current.text, summary }]);
      const next = {...current, text, workflowId: route.workflowId, searchMode: "direct"};
      for (const key of ["region","rent_manwon","deposit_manwon"]) if (route[key] != null) next[key] = route[key];
      if (/전세/.test(text) && !/월세/.test(text)) next.rent_manwon = null;
      onRoute("homes", next); setDraft("");
      requestAnimationFrame(() => thread.current?.querySelector(".direct-current")?.scrollIntoView({block:"nearest"}));
    } catch { if (!controller.signal.aborted) setChatError("조건을 읽지 못했어요. 다시 보내 주세요."); }
    finally { if (!controller.signal.aborted) setSending(false); chatFlight.current = null; }
  }
  return <section className="direct-search" aria-label="마루와 매물 찾기">
    <div className="direct-panel direct-conversation">
      <header className="direct-header"><img src={maruImage} alt="" /><div><small>마루와 대화</small><h2>조건에 맞는 집 찾기</h2></div></header>
      <div ref={thread} className="direct-thread">
        {history.map((turn, i) => <React.Fragment key={i}><p className="direct-user">{turn.text}</p><p className="direct-reply">{turn.summary} 조건으로 검색했어요.</p></React.Fragment>)}
        <p className="direct-user direct-current">{current.text}</p>
        <p className="direct-reply">{summary} 조건으로 최근 임대차 실거래를 비교해요. {inherited.length > 0 && `저장한 기본정보에서 ${inherited.join("·")}을 가져왔어요.`}</p>
        {needsChoice && <div className="direct-options">
          <p className="direct-reply">이 조건으로 찾을까요? 지역이나 예산을 바꾸거나, 출근지와 생활환경까지 정해서 찾을 수 있어요.</p>
          <button type="button" onClick={() => onRoute("homes", {...current, searchMode:"direct"})}>이 조건으로 매물 찾기</button>
          <button type="button" onClick={() => criteriaInput.current?.focus()}>지역·예산 입력하기</button>
          <button type="button" onClick={() => onRoute("homes", {...current, searchMode:"commute"})}>통근·생활환경 조건 정하기</button>
        </div>}
        <div role="status">{status ? <p className="direct-reply">{status}</p> : items.length > 0 && <p className="direct-reply">조건에 맞는 사례 {items.length}건을 찾았어요. 집을 눌러 위치를 비교해 보세요. 현재 입주 가능 여부는 별도 확인이 필요해요.</p>}</div>
        {loading && <Skeleton variant="direct" label="매물 목록을 불러오고 있어요." count={4} />}
        {items.map((item) => <button key={item.id} type="button" className="direct-row" aria-pressed={active === item.id} onClick={() => setActive(item.id)}>
          <span><b>{item.title}</b><small>{item.location}</small><small>{[item.roomType || item.buildingType, item.area != null && `${item.area}㎡`, item.floor != null && `${item.floor}층`].filter(Boolean).join(" · ")}</small></span><span className="direct-price">{price(item)}{item.lease === "월세" && <small>보증금 {money(item.deposit)}</small>}</span></button>)}
        {!items.length && region && status && !loading && <button type="button" onClick={()=>setAttempt(n=>n+1)}>다시 조회</button>}
      </div>
      <form onSubmit={send} className="direct-composer">{chatError && <p role="alert">{chatError}</p>}<label><span>마루에게 검색 조건 변경 요청</span><input ref={criteriaInput} maxLength={450} value={draft} onChange={e=>setDraft(e.target.value)} placeholder="지역이나 예산을 바꿔서 찾아보세요" /></label><button disabled={sending || !draft.trim()}>{sending ? "확인 중" : "보내기"}</button></form>
    </div>
    <aside className="direct-panel direct-side"><h2>매물 탐색 지도</h2>
      <div className="direct-map">{loading ? <Skeleton variant="fill" label="매물 위치를 확인하고 있어요." /> : pins.length ? <PropertyPinMap pins={pins} boundsListings={pins} activeId={active} selectedIds={none} showListingDetails focusRequest={focusRequest} onPinClick={item=>setActive(item.id)} /> : <p>{items.length ? "표시할 좌표가 없어요. 목록에서 주소를 확인해 주세요." : "검색된 집의 위치가 여기에 표시돼요."}</p>}</div>
      <section><h3>{focused ? focused.title : "이번 대화에서 정한 조건"}</h3>{focused ? <><Facts rows={[["위치",focused.buildingAddress || focused.location],["보증금",money(focused.deposit)],["월세",money(focused.rent)],["계약일",focused.contractDate || "미확인"]]} />
        {!pins.includes(focused) && <p>이 집은 지도 좌표가 확인되지 않았어요.</p>}<button className="direct-confirm" onClick={()=>onSelect(focused)}>이 매물 선택해 두기</button></> : <Facts rows={[["찾는 지역",region || "미입력"],["거래 조건",summary || "미입력"]]} />}</section>
      <details open><summary>저장한 주거 기본정보</summary><Facts rows={[["희망 지역",saved?.targetRegions?.map(regionName).join(", ") || "미입력"],["거래 유형",saved?.dealType || "미입력"],["보증금 상한",money(saved?.depositBudget)],["월세 상한",money(saved?.rentBudget)],["선호 구조",saved?.roomTypes?.join(", ") || "미입력"]]} /></details>
    </aside>
  </section>;
}
