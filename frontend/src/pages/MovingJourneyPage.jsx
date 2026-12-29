// 이사 이사 여정 화면을 표시합니다.
import React, { useEffect, useMemo, useRef, useState } from "react";
import { FiArrowLeft, FiArrowRight, FiCalendar, FiChevronRight, FiEdit2, FiExternalLink, FiFlag, FiHome, FiImage, FiMapPin, FiTruck } from "react-icons/fi";
import maruImage from "../assets/maru-beaver.png";
import maruMotion from "../assets/maru-motion.mp4";
import { loadMoveConditions } from "../utils/conditionsStore";
import PropertyPinMap from "../components/PropertyPinMap";
import { ListingComparisonTable } from "./PropertyMapSearchPage";
import MaruSampleReviews from "../features/maru/MaruSampleReviews";
import DocumentsPage from "./DocumentsPage";
import JourneyOfferSearch from "../features/journey/JourneyOfferSearch";
import JourneyPolicyAnalysis from "../features/journey/JourneyPolicyAnalysis";
import PageHeader from "../components/PageHeader";
import ScheduleCalendarModal, { ScheduleCalendar, findMoveSchedule, scheduleEnd, withMoveDate, withSchedules } from "../features/mypage/ScheduleCalendarModal";
import { compareHomes } from "../features/journey/compareHomes";
import { rentalCaseNote, canReviewHousingPolicy } from "../features/journey/listingToHome";
import CompareHomeCard, { CompareFooter } from "../features/journey/CompareHomeCard";
import JourneyWelcome from "../features/journey/JourneyWelcome";
import MaruCompareSummary from "../features/journey/MaruCompareSummary";
import { DemoCompare, DemoContract, DemoMoving, DemoMoveIn, demoScenario, demoStageTasks } from "./MovingJourneyDemo";
import "./MovingJourneyPage.css";

const stageNames = ["대시보드", "동네 찾기", "집 비교하기", "계약·보증 확인", "이사 준비하기", "입주 후 마무리"];
const tasks = {
  3: ["계약서·등기사항에서 주소와 임대인 확인", "관리비 항목과 입주일 확인", "보증금 반환보증 문의", "중개사에게 확인할 질문 정리"],
  4: ["이사업체 예약 및 배상 범위 확인", "관리실과 공과금 이전 일정 확인", "잔금과 열쇠 인수 시간 확정"],
  5: ["입주 상태와 계량기 기록", "전입신고와 확정일자 확인", "보증 신청과 발급 상태 확인"],
};

export { tasks as journeyTasks };

function TransparentMaruVideo() {
  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!video || !canvas || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) return;
    let stopped = false;
    let frameId;
    let firstFrame = true;
    const schedule = () => {
      frameId = video.requestVideoFrameCallback
        ? video.requestVideoFrameCallback(drawFrame)
        : window.requestAnimationFrame(drawFrame);
    };
    const drawFrame = () => {
      if (stopped) return;
      try {
        context.drawImage(video, 0, 0, canvas.width, canvas.height);
        const frame = context.getImageData(0, 0, canvas.width, canvas.height);
        const pixels = frame.data;
        for (let index = 0; index < pixels.length; index += 4) {
          const opacity = Math.min(1, Math.max(0, (Math.max(255 - pixels[index], 255 - pixels[index + 1], 255 - pixels[index + 2]) - 12) / 42));
          if (opacity < 1) {
            for (let color = 0; color < 3; color += 1) {
              pixels[index + color] = opacity ? Math.max(0, Math.min(255, (pixels[index + color] - 255 * (1 - opacity)) / opacity)) : 0;
            }
            pixels[index + 3] = Math.round(opacity * 255);
          }
        }
        context.putImageData(frame, 0, 0);
        if (firstFrame) { firstFrame = false; setReady(true); }
      } catch {
        setFailed(true);
        return;
      }
      schedule();
    };
    const start = () => { if (!stopped) schedule(); };
    video.addEventListener("loadeddata", start);
    if (video.readyState >= 2) start();
    video.play().catch(() => setFailed(true));
    return () => {
      stopped = true;
      video.removeEventListener("loadeddata", start);
      if (frameId !== undefined) {
        if (video.cancelVideoFrameCallback) video.cancelVideoFrameCallback(frameId);
        else window.cancelAnimationFrame(frameId);
      }
    };
  }, []);

  return <div className={`journey-maru-media${ready ? " is-ready" : ""}${failed ? " is-fallback" : ""}`}>
    <video ref={videoRef} muted loop playsInline preload="metadata" aria-hidden="true" onError={() => setFailed(true)}>
      <source src={maruMotion} type="video/mp4" />
    </video>
    <canvas ref={canvasRef} width="640" height="640" role="img" aria-label="통나무를 들고 움직이는 마루" />
    <img className="journey-maru-static" src={maruImage} alt="통나무를 들고 있는 마루" />
  </div>;
}
const dateFields = [["contract", "계약 예정일"], ["balance", "잔금 예정일"], ["move", "입주 예정일"]];
const policies = {
  lh: {
    title: "LH 공공임대",
    detail: "후보 지역의 공고에서 접수 기간과 입주 예정 시기를 확인하고 민간 임대와 함께 비교하세요.",
    label: "LH청약플러스 공고",
    url: "https://apply.lh.or.kr/lhapply/apply/wt/wrtanc/selectWrtancList.do?mi=1026",
  },
  rent: {
    title: "청년 월세 지원",
    detail: "관할 시·군·구 공고에서 신청 기간과 거주·계약 요건을 확인하세요. 지원금 확정 전에는 비교 비용에 반영하지 않아요.",
    label: "온통청년 정책 찾기",
    url: "https://www.youthcenter.go.kr/",
  },
  moving: {
    title: "청년 이사비 지원",
    detail: "해당 지자체의 공고를 확인하고, 업체 예약 전에 견적서와 영수증을 받을 수 있는지 확인하세요.",
    label: "온통청년 정책 찾기",
    url: "https://www.youthcenter.go.kr/",
  },
};
const returnGuaranteeUrl = "https://www.khug.or.kr/hug/web/ig/dr/igdr000001.jsp";
const movingQuoteUrl = "https://www.miso.kr/moving";
const protectionByStage = {
  3: {
    title: "보증금 반환보증 · 계약 전 확인",
    detail: "보증금이 있는 월세도 주택과 계약 조건에 따라 신청할 수 있어요. 계약 전에 등기사항의 권리관계와 보증 대상 여부를 확인하고, 필요한 서류를 중개사와 보증기관에 물어보세요.",
    label: "HUG 반환보증 조건 확인",
    url: returnGuaranteeUrl,
  },
  4: {
    title: "이사 중 파손·분실에 대비하기",
    detail: "업체에 적재물배상책임보험과 이사화물배상책임보험의 가입 증빙을 요청하세요. 운송과 포장·운반 중 파손이 어디까지 보상되는지, 보상 한도와 제외 품목, 사고 접수 절차도 확인해요.",
    label: "한국소비자원 이사 피해 예방 안내",
    url: "https://www.kca.go.kr/home/sub.do?cate=00000051&menukey=4004&mode=view&no=1004455170",
  },
  5: {
    title: "보증금 반환보증 · 신청·발급 확인",
    detail: "신청 기한과 서류를 확인하고 접수 상태를 기록하세요. 보증서가 발급되면 주소·보증금·보증 기간을 계약서와 대조해요.",
    label: "HUG 신청 절차와 제출서류",
    url: "https://www.khug.or.kr/hug/web/ig/dr/igdr000002.jsp",
  },
};
// [key, label, required, type] · 집 비교하기의 4개 지표를 계산하는 데 쓰는 입력값
const listingFields = [
  ["deposit", "보증금 (만원)", true], ["rent", "월세 (만원)", true],
  ["maintenance", "관리비 (만원)"], ["brokerFee", "중개수수료 (만원)"], ["movingCost", "이사비 (만원)"],
  ["stationName", "가까운 지하철역", false, "text"], ["stationMinutes", "역까지 도보 (분)"], ["area", "전용면적 (㎡)"],
];
const MAX_COMPARE_HOMES = 3;
const dateFormatter = new Intl.DateTimeFormat("ko-KR", { month: "long", day: "numeric", timeZone: "UTC" });

function daysUntil(date) {
  const today = new Date();
  const day = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
  return (Date.parse(date) - day) / 86400000;
}

function PolicyCard({ kind, region, policy = policies[kind] }) {
  return (
    <article className="journey-policy">
      <h3>{policy.title}</h3>
      <p>{region ? region + " 기준으로 확인해보세요. " : ""}{policy.detail}</p>
      <a href={policy.url} target="_blank" rel="noreferrer">{policy.label}</a>
    </article>
  );
}

/** 관심 매물 추가·수정 폼. initial이 있으면 그 매물을 고친다. */
function HomeForm({ onSave, onCancel, homes, initial, onImport }) {
  const [error, setError] = useState("");
  // 예전 형식으로 저장한 매물은 중개·이사비가 합계 한 칸(oneTime)이었다.
  const legacyOneTime = initial && initial.brokerFee == null && initial.movingCost == null ? initial.oneTime : null;
  function submit(event) {
    event.preventDefault();
    const fields = Object.fromEntries(new FormData(event.currentTarget));
    const title = fields.title.trim();
    const url = fields.url.trim();
    if (!title || (url && !/^https?:\/\//i.test(url))) {
      setError("매물 이름을 입력하고, 링크는 http 또는 https 주소로 넣어주세요.");
      return;
    }
    if (homes.some(home => home.id !== initial?.id && (url ? home.url === url : !home.url && home.title === title))) {
      setError("이미 비교에 추가한 매물이에요.");
      return;
    }
    const amounts = Object.fromEntries(listingFields.map(([key, , , type]) => [
      key, fields[key].trim() === "" ? null : type === "text" ? fields[key].trim() : Number(fields[key]),
    ]));
    const splitEntered = amounts.brokerFee != null || amounts.movingCost != null;
    onSave({
      ...initial, ...amounts, id: initial?.id ?? crypto.randomUUID?.() ?? String(Date.now()),
      oneTime: splitEntered ? null : initial?.oneTime ?? null,
      title, url, available: fields.available, question: fields.question.trim(),
    });
  }
  return (
    <form className="journey-form" onSubmit={submit}>
      <h3>{initial ? initial.title + " 정보 수정" : "관심 매물 추가"}</h3>
      {!initial && onImport && <div className="journey-import">
        <div>
          <strong>매물 검색 지도에서 가져오기</strong>
          <p>지도에서 매물을 고르면 가격·관리비·면적과 가까운 지하철역 도보 시간을 함께 가져와요.</p>
        </div>
        <button className="journey-primary" type="button" onClick={onImport}>매물 검색에서 가져오기</button>
      </div>}
      {!initial && onImport && <p className="journey-meta">또는 아래에 직접 입력하세요.</p>}
      {legacyOneTime != null && <p className="journey-meta">예전에 입력한 중개·이사비 합계는 {legacyOneTime}만 원이에요. 중개수수료와 이사비로 나눠 입력해 주세요.</p>}
      <div className="journey-fields">
        <label>매물 이름<input name="title" required maxLength={60} defaultValue={initial?.title} autoFocus={Boolean(initial)} /></label>
        <label>매물 링크<input name="url" type="url" placeholder="https://" maxLength={1000} defaultValue={initial?.url} /></label>
        {listingFields.map(([key, label, required, type]) => (
          <label key={key}>{label}
            {type === "text"
              ? <input name={key} maxLength={30} placeholder="예: 센텀시티역" defaultValue={initial?.[key] ?? ""} />
              : <input name={key} type="number" min="0" max="100000" step={key === "stationMinutes" ? "1" : key === "area" ? "any" : "0.1"} required={required} placeholder={required ? undefined : "정보 없음"} defaultValue={initial?.[key] ?? ""} />}
          </label>
        ))}
        <label>입주 가능일<input name="available" type="date" defaultValue={initial?.available} /></label>
        <label>중개사에게 물어볼 질문<input name="question" maxLength={140} defaultValue={initial?.question} /></label>
      </div>
      {error && <p role="alert">{error}</p>}
      <div className="journey-actions">
        <button className="journey-primary" type="submit">{initial ? "수정 내용 저장" : "매물 저장"}</button>
        <button type="button" onClick={onCancel}>취소</button>
      </div>
    </form>
  );
}

function ListingLifestyleComparison({ homes, search }) {
  const ordered = search?.rentalExampleConditions?.preferenceOrder ?? [];
  const selected = search?.preferences ?? [];
  const evidence = homes.map(home => new Map((home.lifestyleEvidence ?? []).map(item => [item.key, item])));
  const labels = new Map(homes.flatMap(home => (home.lifestyleEvidence ?? []).map(item => [item.key, item.label])));
  selected.forEach(item => labels.set(item.key, item.label));
  const criteria = [...new Set([...ordered, ...selected.map(item => item.key), ...labels.keys()])];
  return <section className="map-compare journey-final-table journey-lifestyle-table" aria-label="생활선호 점수 비교">
    <h3>생활선호 점수와 도보시간 비교</h3>
    {criteria.length ? <div className="map-compare-scroll">
      <table className="map-compare-table" aria-label="매물별 생활선호 점수">
        <thead><tr><th scope="col">생활선호</th>{homes.map((home, index) => <th scope="col" key={home.id}>
          {String.fromCharCode(65 + index)} · {home.title}
          {home.sourceKind === "SAMPLE" && <small>예시 매물</small>}
        </th>)}</tr></thead>
        <tbody>
          <tr className="emphasis"><th scope="row">생활환경 종합</th>{homes.map(home => <td key={home.id}>
            {Number.isFinite(home.lifestyleScore ?? home.score) ? (home.lifestyleScore ?? home.score) + "점" : "미산정"}
          </td>)}</tr>
          {criteria.map(key => {
            const rank = ordered.indexOf(key) + 1;
            return <tr key={key}>
              <th scope="row">{labels.get(key) ?? search?.comparisonPreferenceLabels?.[key] ?? key}{rank > 0 && <small>{rank}순위</small>}</th>
              {homes.map((home, i) => {
                const item = evidence[i].get(key);
                const hasScore = Number.isFinite(item?.score) && item.includedInScore;
                return <td key={home.id}>
                  <strong>{hasScore ? item.score + "점" : "미산정"}</strong>
                  {Number.isFinite(item?.minutes) && <small>{home.sourceKind === "SAMPLE" ? "추정 도보 " : "도보 "}{item.minutes}분
                    {Number.isFinite(item.target) && " · 목표 " + item.target + "분"}</small>}
                </td>;
              })}
            </tr>;
          })}
        </tbody>
      </table>
    </div> : <p>이번 매물 비교에 적용된 생활선호 조건이 없어요.</p>}
  </section>;
}

function RankedHomeCosts({ entries, pickedId, onPick, onEdit, onRemove, reviewPreferences }) {
  const amount = value => Number.isFinite(value) ? value.toLocaleString("ko-KR") + "만 원" : "미확인";

  return <section className="map-compare journey-final-table" aria-labelledby="journey-ranked-costs">
    <h3 id="journey-ranked-costs">보증금·월 고정비 비교</h3>
    <div className="map-compare-scroll">
      <table className="map-compare-table">
        <thead><tr>
          <th scope="col">항목</th>
          {entries.map(({ home }, index) => <th scope="col" key={home.id}>
            <label className="flex cursor-pointer items-center gap-2">
              <input type="radio" name="journey-compare-pick" checked={pickedId === home.id}
                onChange={() => onPick(home.id)} aria-label={home.title + " 최종 주거지로 선택"} />
              <span>{String.fromCharCode(65 + index)} · {home.title}</span>
            </label>
            <small>{rentalCaseNote(home) || "직접 추가한 매물"}</small>
          </th>)}
        </tr></thead>
        <tbody>
          <tr className="emphasis"><th scope="row">보증금</th>
            {entries.map(({ home }) => <td key={home.id}><strong>{amount(home.deposit)}</strong></td>)}
          </tr>
          <tr className="emphasis"><th scope="row">월 고정비<small>월세 + 관리비</small></th>
            {entries.map(({ home, metrics }) => <td key={home.id}>
              <strong>{amount(metrics.monthly.incomplete ? null : metrics.monthly.total)}</strong>
              <small className="mt-1 block">월세 {amount(home.rent)} · 관리비 {amount(home.maintenance)}</small>
            </td>)}
          </tr>
          <tr><th scope="row">예시 후기</th>
            {entries.map(({ home }) => <td key={home.id} className="align-top">
              {["RENTAL_TRANSACTION", "SAMPLE"].includes(home.sourceKind)
                ? <div className="[&>section]:p-0" aria-label={home.title + " 예시 후기"}>
                    <MaruSampleReviews preferences={reviewPreferences} />
                  </div>
                : <span>제공되는 후기가 없어요.</span>}
            </td>)}
          </tr>
          <tr><th scope="row">매물 관리</th>
            {entries.map(({ home }) => <td key={home.id}>
              <div className="journey-actions">
                {home.url && <a href={home.url} target="_blank" rel="noreferrer">매물 원문</a>}
                <button type="button" onClick={() => onEdit(home.id)} aria-label={home.title + " 정보 수정"}>정보 수정</button>
                <button type="button" onClick={() => onRemove(home)} aria-label={home.title + " 비교에서 빼기"}>비교에서 빼기</button>
              </div>
            </td>)}
          </tr>
        </tbody>
      </table>
    </div>
  </section>;
}

function HomeCard({ entry, picked, onPick, onEdit, onRemove }) {
  const { home } = entry;
  return (
    <CompareHomeCard entry={entry} picked={picked} onPick={onPick} note={rentalCaseNote(home)}>
      {home.question && <p>확인 질문 · {home.question}</p>}
      <div className="journey-actions">
        {home.url && <a href={home.url} target="_blank" rel="noreferrer">매물 원문</a>}
        <button type="button" onClick={onEdit} aria-label={home.title + " 정보 수정"}>정보 수정</button>
        <button type="button" onClick={onRemove} aria-label={home.title + " 비교에서 빼기"}>비교에서 빼기</button>
      </div>
    </CompareHomeCard>
  );
}

export default function MovingJourneyPage({
  view, onViewChange, onBack, plan, onUpdate, onMaru, onSupport, onDocuments, policySavePending,
  demo, onStart, onExitDemo, onImportListings, recommendingRegion, onRecommendHomes, renderRankedListings, embedded = false, onMyPage,
  // 마이페이지에 넣었을 때 안내 카드 바로 위에 끼워 넣을 내용 (예: 입주 후 관리의 이사 체크리스트)
  stageExtra = null,
}) {
  const stageTasks = demo ? demoStageTasks : tasks;
  const [conditions] = useState(loadMoveConditions);
  // 매물 폼: false(닫힘) · "new"(추가) · 매물 id(수정)
  const [adding, setAdding] = useState(false);
  const area = plan.area;
  const region = area ? area.city + " " + area.name : "";
  const rankedFlow = !demo && !embedded && Boolean(renderRankedListings && area?.maruSearch);
  const group = area ? plan.regions[region] : null;
  const homes = group?.homes ?? [];
  const selected = homes.find(home => home.id === group?.selectedId);
  const checked = (selected && group?.progress?.[selected.id]) || [];
  // 이사 일정·현황의 '내가 고른 동네·집' 카드: 매물 사진(있으면)과 가격 요약.
  const homePhoto = [selected?.image, selected?.imageUrl, selected?.photo, Array.isArray(selected?.photos) ? selected.photos[0] : null, Array.isArray(selected?.images) ? selected.images[0] : null]
    .find(value => typeof value === "string" && /^(https?:|data:image\/|\/)/.test(value)) ?? "";
  const homePrice = selected ? [
    `보증금 ${Number.isFinite(selected.deposit) ? selected.deposit.toLocaleString("ko-KR") : "미확인"} / 월세 ${Number.isFinite(selected.rent) ? selected.rent.toLocaleString("ko-KR") : "미확인"}만 원`,
    selected.maintenance != null ? `관리비 ${selected.maintenance}만 원` : "관리비 미확인",
  ].join(" · ") : "";
  // 마루에서 고른 생활선호가 있으면 매물별 가까운 시설도 함께 비교한다.
  const comparison = compareHomes(homes, demo ? [] : area?.preferences);
  // 집 비교하기에서 카드로 고른 매물. 이동 버튼을 누르기 전까지는 계약 대상(selectedId)을 바꾸지 않는다.
  const [pickId, setPickId] = useState(null);
  // 입주 예정일 카드의 "날짜 등록/일정 수정"으로 여는 캘린더(입주 예정일 체크가 켜진 입력 창까지 함께 엽니다).
  const [moveCalendar, setMoveCalendar] = useState(null);
  const picked = homes.find(home => home.id === pickId) ?? selected ?? (homes.length === 1 ? homes[0] : null);
  const editingHome = homes.find(home => home.id === adding);
  const canAddHome = !adding && homes.length < MAX_COMPARE_HOMES;
  const dates = plan.dates;
  const complete = [Boolean(area), Boolean(selected), ...[3, 4, 5].map(stage => (
    Boolean(selected) && stageTasks[stage].every(task => checked.includes(task))
  ))];
  const firstOpen = complete.indexOf(false) + 1;
  const currentStep = view === 6 ? 2 : view === 3 ? 3 : 1;
  const mapHomes = useMemo(() => rankedFlow ? [] : homes.filter(home => Number.isFinite(home.lat) && Number.isFinite(home.lng)
    && Number.isFinite(home.deposit) && Number.isFinite(home.rent)), [homes, rankedFlow]);
  const comparedFacilities = Object.fromEntries(homes.filter(home => Array.isArray(home.nearbyFacilities))
    .map(home => [home.id, { status: "done", items: home.nearbyFacilities }]));
  const summaryItems = !selected ? [
    ["보증금 예산", conditions?.depositBudget != null ? `${conditions.depositBudget.toLocaleString()}만 원` : "미입력"],
    ["월세 예산", conditions?.rentBudget != null ? `${conditions.rentBudget.toLocaleString()}만 원` : "미입력"],
    ["희망 지역", region || "미선택"], ["거래 유형", conditions?.dealType || "미입력"],
  ] : [["선택한 집", selected?.title || "미선택"], ["보증금 / 월세", selected ? `${selected.deposit?.toLocaleString("ko-KR") ?? "미확인"} / ${selected.rent?.toLocaleString("ko-KR") ?? "미확인"}만 원` : "미선택"], ["관리비", selected?.maintenance != null ? `${selected.maintenance}만 원` : "미확인"]];
  const journeyStages = [[1, "맞춤 주거 탐색"], [6, "주거지원 맞춤 분석"], [3, "안전한 계약"]];
  const nextTask = firstOpen < 3 ? ["이사 준비 완료", "마루의 맞춤 추천 받기", "계약을 검토할 집 고르기"][firstOpen]
    : stageTasks[firstOpen].find(task => !checked.includes(task));
  // 외부 견적 사이트로 나가는 링크라 버튼 대신 설명과 ↗ 표시가 있는 링크 카드로 보여줍니다.
  const movingQuoteLink = view === 4 && (
    <a className="journey-quote-link" href={movingQuoteUrl} target="_blank" rel="noopener noreferrer">
      <span className="journey-quote-icon" aria-hidden="true"><FiTruck /></span>
      <span className="journey-quote-text"><strong>미소에서 이사 견적 비교하기</strong><small>여러 이사 업체 견적을 한 번에 받아볼 수 있어요.</small></span>
      <FiExternalLink className="journey-quote-out" aria-label="새 창에서 열림" />
    </a>
  );
  const mergedChecklist = embedded && typeof stageExtra === "function";
  const emptyGuide = <div className="journey-empty-guide">
    <span className="journey-empty-guide-icon" aria-hidden="true">{area ? <FiHome /> : <FiMapPin />}</span>
    <div className="journey-empty-guide-text">
      <strong>{area ? "아직 고른 집이 없어요" : "아직 고른 동네가 없어요"}</strong>
      <p>집을 고르면 그 집 기준의 이사 준비·입주 후 할 일이 함께 표시돼요.</p>
    </div>
    <button type="button" className="journey-primary journey-empty-guide-cta" onClick={() => goTo(area ? 2 : 1)}>{area ? "집 비교로 이동" : "동네 찾기로 이동"}<FiArrowRight aria-hidden="true" /></button>
  </div>;
  // 입주 예정일이 지나면 카드에서 자동으로 내립니다(저장된 일정은 지우지 않아 캘린더의 지난 일정에서 볼 수 있습니다).
  // 여러 날로 등록한 입주 일정은 마지막 날이 지날 때까지 남겨 둡니다.
  const activeMoveDate = (() => {
    const move = dates?.move || "";
    if (!/^\d{4}-\d{2}-\d{2}$/.test(move)) return "";
    const item = findMoveSchedule(plan.schedules);
    const end = item?.date === move ? scheduleEnd(item) : move;
    return end >= new Date().toLocaleDateString("sv-SE") ? move : "";
  })();
  // 등록했던 입주 예정일이 지났으면 "아직 등록 안 함" 대신 입주 후 할 일을 안내합니다.
  const movePassed = !activeMoveDate && /^\d{4}-\d{2}-\d{2}$/.test(dates?.move || "");
  const moveDday = (() => {
    if (!activeMoveDate) return "";
    const days = Math.round((new Date(`${activeMoveDate}T00:00:00`) - new Date(`${new Date().toLocaleDateString("sv-SE")}T00:00:00`)) / 86400000);
    return days > 0 ? `D-${days}` : days === 0 ? "D-day" : "진행 중";
  })();
  const openItems = [
    selected?.question && !checked.includes(demo ? demoStageTasks[3][1] : tasks[3][3]) ? [selected.question, 3] : null,
    homes.some(home => home.maintenance == null) ? ["관심 매물 관리비 미확인", 2] : null,
    selected && !checked.includes(demo ? demoStageTasks[4][3] : tasks[4][2]) ? ["잔금·열쇠 인수 시간 미확정", 4] : null,
  ].filter(Boolean).slice(0, 2);

  useEffect(() => {
    setAdding(false);
    setPickId(null);
  }, [view]);

  function goTo(next) {
    onViewChange(next);
  }
  function openMoveCalendar() {
    // 지난 입주 예정일은 고치지 않고, 오늘 날짜에서 새로 등록하게 합니다.
    const item = activeMoveDate ? findMoveSchedule(plan.schedules) : null;
    const date = item?.date ?? (activeMoveDate || new Date().toLocaleDateString("sv-SE"));
    setMoveCalendar({ date, id: item?.id ?? null, move: true });
  }
  const refindDialog = useRef(null);
  function requestRefind() {
    if (area && !demo) refindDialog.current?.showModal();
    else onMaru();
  }
  function closeRefind() {
    refindDialog.current?.close();
  }
  // 예 → 마루 맞춤 분석의 조건 확인 화면("마루가 이 조건으로 추천할게요")으로 바로 이동
  function confirmRefind() {
    closeRefind();
    onMaru();
  }
  function updateGroup(change) {
    onUpdate(current => {
      const existing = current.regions[region] ?? { homes: [], progress: {} };
      return { ...current, regions: { ...current.regions, [region]: change(existing) } };
    });
  }
  function selectAgentHome(offer, batch) {
    const [city, ...district] = offer.region.split(" ");
    const name = district.join(" ");
    const key = city + " " + name;
    const home = { id: offer.id, title: offer.title, address: offer.region, agentRegion: offer.region,
      sourceKind: offer.source_kind, contractDate: offer.contract_date,
      deposit: offer.deposit_won == null ? null : offer.deposit_won / 10000,
      rent: offer.monthly_rent_won == null ? null : offer.monthly_rent_won / 10000,
      maintenance: offer.maintenance_won == null ? null : offer.maintenance_won / 10000, area: offer.area_square_meters,
      agentOffer: { conversation: batch.conversation, search: batch.search } };
    const previous = plan.regions[key];
    if (previous?.homes.length >= MAX_COMPARE_HOMES && !previous.homes.some(item => item.id === home.id)) {
      window.alert("집 비교 목록에서 자리를 비운 뒤 선택해 주세요.");
      return;
    }
    onUpdate(current => {
      const old = current.regions[key] ?? { homes: [], progress: {} };
      return { ...current, area: current.area?.city === city && current.area?.name === name ? current.area : { city, name },
        regions: { ...current.regions, [key]: { ...old, selectedId: home.id,
          homes: [...old.homes.filter(item => item.id !== home.id), home] } } };
    });
    goTo(6);
  }
  function selectHome(home) {
    updateGroup(current => ({ ...current, selectedId: home.id }));
    goTo(6);
  }
  function removeHome(home) {
    updateGroup(current => {
      const { [home.id]: removed, ...progress } = current.progress;
      return {
        ...current, progress, homes: current.homes.filter(item => item.id !== home.id),
        selectedId: current.selectedId === home.id ? null : current.selectedId,
      };
    });
  }
  function toggleTask(task) {
    updateGroup(current => {
      const saved = current.progress[selected.id] ?? [];
      const next = saved.includes(task) ? saved.filter(item => item !== task) : [...saved, task];
      return { ...current, progress: { ...current.progress, [selected.id]: next } };
    });
  }

  const contractReview = <>
    {selected?.question && <details className="journey-compact"><summary>비교할 때 적은 질문</summary><p>{selected.question}</p></details>}
    {selected ? <section className="journey-tasks"><header><h2>계약 전 확인할 일</h2><span className="journey-tag">{stageTasks[3].filter(task => checked.includes(task)).length}/{stageTasks[3].length}</span></header><div className="journey-checklist">{stageTasks[3].map(task => <label key={task}><input type="checkbox" checked={checked.includes(task)} onChange={() => toggleTask(task)} />{task}</label>)}</div></section> : <p>주거지를 선택하면 계약 전 확인 상태를 기록할 수 있어요.</p>}
    <PolicyCard policy={protectionByStage[3]} />
  </>;

  if (![-1, 0, 1, 2, 3, 4, 5, 6].includes(view)) {
    return <section className="journey journey-card"><h2>이사여정 화면을 찾을 수 없습니다.</h2><button type="button" onClick={() => goTo(1)}>맞춤 주거 탐색으로 이동</button></section>;
  }
  if (view === -1) {
    return <JourneyWelcome onStart={onStart} fallback={<TransparentMaruVideo />} />;
  }

  return (
    <section className={`journey journey-shell${!embedded ? ` journey-workspace journey-step-${currentStep}` : ""}${embedded ? " journey-embedded" : ""}`} aria-label="이사 여정">
      {!embedded && <nav className="journey-progress" aria-label="이사 단계">
        <ol className="journey-progress-list">
          {journeyStages.map(([target, name], index) => {
            const active = currentStep === index + 1;
            return <li key={target} data-current={active}>
              <button type="button" aria-current={active ? "step" : undefined} onClick={() => goTo(target)}>
                <span className="journey-progress-number">{String(index + 1).padStart(2, "0")}</span>
                <span className="journey-progress-copy"><strong>{name}</strong><small>{["동네와 매물 선택", "지원 대상과 신청 자료", "원문과 계약 검토"][index]}</small></span>
              </button>
            </li>;
          })}
        </ol>
        <button className="journey-progress-account" type="button" onClick={onMyPage}>마이페이지</button>
      </nav>}
      <div className="journey-main">
        {demo && <aside className="journey-demo-banner">
          <div><strong>발표 예시 · 서울에서 {demoScenario.destination}으로</strong><p>가상 1인 가구의 매물·계약·이사 과정을 체험해요. 실제 정책은 공식 공고를 참고했어요.</p></div>
          <button type="button" onClick={onExitDemo}>예시 나가기</button>
        </aside>}
        {!embedded && !rankedFlow && (view === 1 || view === 2) && <nav className="journey-explore-tabs" aria-label="맞춤 주거 탐색">
          <button type="button" aria-current={view === 1 ? "page" : undefined} onClick={() => goTo(1)}>동네 찾기</button>
          <button type="button" aria-current={view === 2 ? "page" : undefined} onClick={() => goTo(2)}>주거지 비교</button>
        </nav>}
        {view === 0 ? <>
          {/* 마이페이지(이사 일정·현황)에서는 페이지 제목이 이미 있으므로 제목·설명 없이 다음 할 일 버튼만 둡니다. */}
          {embedded ? firstOpen > 0 && <div className="journey-next-action">
            {/* 다음 할 일은 버튼 한 줄 대신 '라벨 + 할 일 + 화살표'가 있는 안내 카드로 보여 줍니다. */}
            <button className="journey-next-card my-btn-own" type="button" onClick={() => goTo(firstOpen)}>
              <span className="journey-next-icon" aria-hidden="true"><FiFlag /></span>
              <span className="journey-next-text"><small>다음 할 일</small><strong>{nextTask}</strong></span>
              <span className="journey-next-go" aria-hidden="true"><FiArrowRight /></span>
            </button>
          </div>
          : <PageHeader title="이사 여정" description={region ? `${demo ? demoScenario.destination : region} 이사계획을 확인하고 다음 할 일을 진행할 수 있어요.` : "이사계획을 확인하고 다음 할 일을 진행할 수 있어요."}>
            {firstOpen > 0 && <button className="journey-primary" type="button" onClick={() => goTo(firstOpen)}>다음 할 일 · {nextTask}</button>}
          </PageHeader>}
          {/* 입주 예정일 카드는 마이페이지 "이사 일정·현황"에만 둡니다. 아래 캘린더의 입주 예정일 일정과 연동됩니다. */}
          {embedded && <section className="journey-tasks journey-date-card">
            <span className="journey-date-icon" aria-hidden="true"><FiCalendar /></span>
            <div className="journey-date-body">
              <h2>입주 예정일</h2>
              <p className={activeMoveDate ? "set" : ""}>{activeMoveDate || (movePassed ? "입주를 마치셨나요? 입주 후 할 일을 확인해 보세요." : "아직 등록한 입주 예정일이 없어요.")}{moveDday && <span className="journey-date-dday">{moveDday}</span>}</p>
            </div>
            {movePassed && <button type="button" className="journey-date-edit" onClick={() => goTo(5)}>입주 후 할 일 보기<FiArrowRight aria-hidden="true" /></button>}
            <button type="button" className="journey-date-edit" aria-haspopup="dialog" onClick={openMoveCalendar}><FiEdit2 aria-hidden="true" />{activeMoveDate ? "일정 수정" : "날짜 등록"}</button>
          </section>}
          <div className="journey-cards">
            <section className="journey-card journey-home-card">
              <div className="journey-card-head">
                <h2>내가 고른 동네·집</h2>
                <button type="button" className="journey-link-btn my-btn-own" onClick={() => goTo(area ? 2 : 1)}>{area ? "관심 매물 보기" : "동네 찾기"}<FiChevronRight aria-hidden="true" /></button>
              </div>
              {embedded ? <>
                {/* 마이페이지(이사 일정·현황): 고른 집의 사진 자리 + 동네·집·가격 요약. 사진 필드가 생기면 그대로 채워집니다. */}
                <div className={`journey-home-photo${homePhoto ? " has-photo" : ""}`}>
                  {homePhoto ? <img src={homePhoto} alt={`${selected.title} 사진`} loading="lazy" /> : <div className="journey-home-photo-empty">
                    <span aria-hidden="true"><FiImage /></span>
                    <strong>{selected ? "아직 등록된 집 사진이 없어요" : "집을 고르면 사진이 여기에 보여요"}</strong>
                    <small>{selected ? "매물 사진이 연결되면 이 자리에 표시돼요." : area ? "관심 매물에서 계약할 집을 골라 주세요." : "동네를 정하고 관심 매물을 비교해 보세요."}</small>
                  </div>}
                </div>
                <div className="journey-home-info">
                  <span className="journey-home-region"><FiMapPin aria-hidden="true" />{region || "아직 선택한 동네가 없어요"}</span>
                  {area && <strong className="journey-home-title">{selected?.title ?? `비교 중인 집 ${homes.length}곳`}</strong>}
                  {selected && <span className="journey-home-price">{homePrice}</span>}
                </div>
              </> : <>
                <p>{region || "아직 선택한 동네가 없어요."}</p>
                {area?.conditions && <p>{area.conditions}</p>}
                {area && <p>{selected?.title ?? "비교 중인 집 " + homes.length + "곳"}</p>}
              </>}
            </section>
            {embedded ? <section className="journey-card journey-schedule-card">
              {/* 마이페이지 "이사 일정·현황"에서는 마루 홈의 일정 관리 캘린더를 그대로 둡니다. 같은 plan.schedules를 쓰므로 양쪽이 연동됩니다. */}
              <h2>주요 일정</h2>
              <ScheduleCalendar schedules={Array.isArray(plan.schedules) ? plan.schedules : []}
                onChange={update => onUpdate(current => withSchedules(current, update))} />
            </section> : <section className="journey-card">
              <h2>주요 일정</h2>
              <div className="journey-fields">
                {dateFields.map(([key, label]) => {
                  const remainingDays = dates[key] ? daysUntil(dates[key]) : null;
                  return (
                    <label key={key}>
                      <span className="journey-date-heading">
                        <span>{label}</span>
                        {remainingDays !== null && remainingDays >= 0 && (
                          <strong className="journey-deadline">{remainingDays === 0 ? "D-day" : "D-" + remainingDays}</strong>
                        )}
                      </span>
                      <input type="date" value={dates[key] ?? ""} onChange={event => {
                        const value = event.target.value;
                        // 입주 예정일은 캘린더의 입주 예정일 일정과 함께 바꿉니다.
                        onUpdate(current => key === "move" ? withMoveDate(current, value) : ({ ...current, dates: { ...current.dates, [key]: value } }));
                      }} />
                    </label>
                  );
                })}
              </div>
            </section>}
            {/* 마이페이지(이사 일정·현황)에서는 개인비서 마루 홈의 '오늘 확인할 준비 항목'과 겹치므로 숨깁니다. */}
            {!embedded && <section className="journey-card">
              <h2>확인이 덜 된 항목</h2>
              {openItems.length ? openItems.map(([name, index]) => (
                <button className="journey-open-item my-btn-own" key={name} type="button" onClick={() => goTo(index)}><span className="journey-open-dot" aria-hidden="true" />{name}<FiChevronRight aria-hidden="true" /></button>
              )) : <p>관리비, 집주인에게 물어볼 점, 잔금·열쇠 받는 시간 중 아직 확인하지 않은 게 있으면 여기에 모아 보여 드려요.</p>}
            </section>}
            <section className="journey-card">
              <h2>지역 주거지원</h2>
              <p>청년 월세·이사비 지원과 공공임대 공고를 살펴보세요.</p>
              <button type="button" className="journey-link-btn my-btn-own" onClick={onSupport}>주거지원 정책 모아 보기<FiChevronRight aria-hidden="true" /></button>
            </section>
          </div>
        </> : <section className={"journey-card journey-stage" + (rankedFlow && view === 2 ? " journey-final-compare" : "")} data-stage={view}>
          {!embedded && [1, 2, 3, 6].includes(view) && <>
            <h1 className="journey-accessible-title">{journeyStages[currentStep - 1][1]}</h1>
            <aside className="journey-residence" aria-label="현재 주거지 정보">
              <div className="journey-residence-name"><span>{selected ? "선택한 주거지" : "탐색 중인 지역"}</span><strong>{selected?.title || region || "주거지를 선택해 주세요"}</strong>{selected && region && <small>{region}</small>}</div>
              <dl>{summaryItems.filter(([label]) => !["희망 지역", "선택한 집"].includes(label)).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
              <button type="button" onClick={selected ? () => goTo(2) : requestRefind}>{selected ? "주거지 변경" : "마루와 조건 정하기"}</button>
            </aside>
          </>}
          {/* 마이페이지(embedded)의 이사 준비·입주 후 관리는 마이페이지 제목이 같은 이름이라 단계 제목을 숨깁니다. */}
          {embedded && view >= 4 ? null : view === 3 ? <PageHeader title="안전한 계약" description={selected ? `${selected.title}의 계약 전 확인 사항과 서류를 검토하세요.` : "계약 전 확인 사항과 서류를 검토하세요."} /> : <PageHeader title={view === 6 ? "주거지원 맞춤 분석" : view <= 2 ? "맞춤 주거 탐색" : stageNames[view]} description={`${view === 6 ? "선택한 주거지의 정책과 신청 조건" : stageNames[view]} 내용을 확인하세요.`} />}
          <div className="journey-stage-content">
          {view === 1 && !demo && !embedded && <JourneyOfferSearch onPick={selectAgentHome} />}
          {view === 1 && (rankedFlow ? renderRankedListings(area.maruSearch) : <>
            {area ? <>
              <section className="journey-found-region" aria-label="마루와 정한 동네">
                <div><span className="journey-meta">마루와 정한 동네</span><h2>{region}</h2><p>{area.conditions || "저장한 동네의 주거지를 살펴보세요."}</p></div>
                <button type="button" onClick={requestRefind}>마루와 다시 찾기</button>
              </section>
              <section className="journey-found-results" aria-label="저장한 주거지">
                <header><h2>함께 살펴본 매물</h2><span>{homes.length}곳</span></header>
                {recommendingRegion === region ? <p className="journey-loading-note" role="status">마루와 정한 조건의 매물을 불러오는 중이에요.</p> : !homes.length ? <div className="journey-found-empty"><p>아직 저장한 매물이 없습니다.</p>{onRecommendHomes && <button type="button" onClick={onRecommendHomes}>조건에 맞는 매물 불러오기</button>}{onImportListings && <button type="button" onClick={onImportListings}>매물 검색에서 가져오기</button>}</div> : <div className="journey-found-list">{homes.map(home => <article key={home.id} className="journey-found-home" data-selected={home.id === group?.selectedId}>
                  <div className="journey-found-home-title"><h3>{home.title}</h3>{home.id === group?.selectedId && <span>희망 주거지</span>}</div>
                  {rentalCaseNote(home) && <p className="journey-meta">{rentalCaseNote(home)}</p>}
                  {home.sourceKind === "RENTAL_TRANSACTION" && home.lifestyleScore != null && <p className="journey-meta">검색 당시 생활환경 {home.lifestyleScore}점{home.lifestyleRank != null && ` · ${home.lifestyleRank}위`}</p>}
                  {home.address && <p>{home.address}</p>}
                  <dl><div><dt>보증금 / 월세</dt><dd>{home.deposit?.toLocaleString("ko-KR") ?? "미확인"} / {home.rent?.toLocaleString("ko-KR") ?? "미확인"}만 원</dd></div><div><dt>관리비</dt><dd>{home.maintenance != null ? `${home.maintenance}만 원` : "미확인"}</dd></div><div><dt>교통</dt><dd>{home.stationName ? `${home.stationName}${home.stationMinutes != null ? ` · 도보 ${home.stationMinutes}분` : ""}` : "미확인"}</dd></div><div><dt>전용면적</dt><dd>{home.area != null ? `${home.area}㎡` : "미확인"}</dd></div></dl>
                </article>)}</div>}
              </section>
            </> : <section className="journey-found-empty"><h2>마루와 동네와 매물을 정해보세요.</h2><p>대화에서 정한 지역과 매물이 이 탭에 표시됩니다.</p><button className="journey-primary" type="button" onClick={onMaru}>마루와 동네 찾기</button></section>}
          </>)}
          {view === 2 && <>
            {area ? <>
              {rankedFlow && <h2 className="journey-final-title">매물비교 상세 및 최종선택</h2>}
              {!rankedFlow && <p>{demo ? demoScenario.destination : region} · 초기 필요 자금, 월 고정 주거비, 통근 거리, 전용 면적을 비교해요.</p>}
              {recommendingRegion === region
                ? <p className="journey-loading-note" role="status"><span aria-hidden="true" />마루가 {region}에서 조건에 맞는 매물과 가까운 지하철역을 찾고 있어요…</p>
                : !homes.length && (rankedFlow ? <div className="journey-import">
                  <p>비교할 매물을 먼저 골라주세요.</p>
                  <button type="button" className="journey-primary" onClick={() => goTo(1)}>추천 매물 다시 보기</button>
                </div> : <div className="journey-import">
                  <div>
                    <strong>마루 추천 매물 불러오기</strong>
                    <p>동네 찾기에서 답한 예산·방 구조에 맞는 {region} 매물을 골라 담아요. "매물 추가"로 지도에서 고르거나 직접 입력할 수도 있어요.</p>
                  </div>
                  {onRecommendHomes && <button className="journey-primary" type="button" onClick={onRecommendHomes}>마루 추천 매물 불러오기</button>}
                </div>)}
              {demo ? <DemoCompare comparison={comparison} pickedId={picked?.id} onPick={home => setPickId(home.id)} /> : rankedFlow ? homes.length > 0 && <>
                <RankedHomeCosts entries={comparison.perHome} pickedId={picked?.id} onPick={setPickId}
                  onEdit={setAdding} onRemove={removeHome}
                  reviewPreferences={area.maruSearch?.reviewPreferences ?? area.preferences?.map(item => item.label)} />
                <ListingLifestyleComparison homes={homes} search={area.maruSearch} />
                <section className="map-compare journey-final-table" aria-label="매물 정보와 주요시설">
                  <h3>매물 정보와 주요시설</h3>
                  <ListingComparisonTable selected={homes} facilitiesById={comparedFacilities}
                    showListing={home => setPickId(home.id)} journey />
                </section>
              </> : (
                <div className="journey-explore-split"><div className="journey-homes"><header className="journey-list-heading"><strong>{region}</strong><span>관심 주거지 {homes.length}곳</span></header><details className="journey-comparison-insights"><summary>비교 기준과 추천 근거 보기</summary><MaruCompareSummary comparison={comparison} /></details>
                  {comparison.perHome.map(entry => <HomeCard key={entry.home.id} entry={entry} picked={picked?.id === entry.home.id}
                    onPick={() => setPickId(entry.home.id)} onEdit={() => setAdding(entry.home.id)} onRemove={() => removeHome(entry.home)} />)}
                </div><aside className="journey-explore-map" aria-label="비교 주거지 지도">
                  {mapHomes.length ? <PropertyPinMap pins={mapHomes} boundsListings={mapHomes} selectedIds={picked ? [picked.id] : []} activeId={picked?.id} onPinClick={home => setPickId(home.id)} /> : <div className="journey-map-empty"><h3>지도에 표시할 위치가 없습니다.</h3><p>매물 검색에서 위치 정보가 있는 집을 가져오세요.</p>{onImportListings && <button type="button" onClick={onImportListings}>매물 검색 열기</button>}</div>}
                  <p>지도에서 선택한 집은 비교 목록에도 반영됩니다.</p>
                </aside></div>
              )}
              {adding && <HomeForm key={String(adding)} homes={homes} initial={editingHome} onImport={demo ? undefined : onImportListings} onCancel={() => setAdding(false)} onSave={home => {
                updateGroup(current => editingHome
                  ? { ...current, homes: current.homes.map(item => item.id === home.id ? home : item) }
                  : current.homes.length < MAX_COMPARE_HOMES ? { ...current, homes: [...current.homes, home] } : current);
                setAdding(false);
              }} />}
              {!demo && <PolicyCard kind="rent" region={area?.city} />}

            </> : <>
              <p>동네를 먼저 고르면 그 지역의 관심 매물을 모아 비교할 수 있어요.</p>
              <button type="button" onClick={() => goTo(1)}>저장한 동네 확인</button>
              {!demo && <PolicyCard kind="rent" region={area?.city} />}
            </>}
          </>}
          {view === 6 && <>
            <JourneyPolicyAnalysis key={`${region}:${selected?.id || "none"}`} home={selected} area={area} conditions={conditions} demo={demo} savePending={policySavePending} onChooseHome={() => goTo(2)} onConditions={onMaru} />
          </>}
          {view >= 3 && view <= 5 && <>
            {/* 마이페이지 '이사 체크리스트'는 stageExtra 함수로 화면을 그립니다. 이사 준비·입주 후 할 일과 안내를 넘겨 한 목록에 합칩니다. */}
            {mergedChecklist ? stageExtra({
              home: selected,
              stages: { "이사 준비": stageTasks[4], "입주 전후": stageTasks[5] },
              checked,
              onToggle: toggleTask,
              quoteLink: <a className="journey-quote-link" href={movingQuoteUrl} target="_blank" rel="noopener noreferrer">
                <span className="journey-quote-icon" aria-hidden="true"><FiTruck /></span>
                <span className="journey-quote-text"><strong>미소에서 이사 견적 비교하기</strong><small>여러 이사 업체 견적을 한 번에 받아볼 수 있어요.</small></span>
                <FiExternalLink className="journey-quote-out" aria-label="새 창에서 열림" />
              </a>,
              emptyGuide,
            }) : <>
            {view === 3 && (demo ? <DemoContract key={selected?.id ?? "empty"} home={selected} /> : <DocumentsPage embedded onPolicies={onSupport}>{contractReview}</DocumentsPage>)}
            {selected ? <>
              {view !== 3 && <p className="journey-meta">선택한 집 · {selected.title}</p>}
              {view === 3 && demo && selected.question && <details className="journey-compact"><summary>집 비교에서 적은 질문</summary><p>{selected.question}</p></details>}
              {demo && view === 4 && <DemoMoving moving={plan.moving} quoteLink={movingQuoteLink} onChange={changes =>
                onUpdate(current => ({ ...current, moving: { ...current.moving, ...changes } }))
              } />}
              {demo && view === 5 && <DemoMoveIn moveDate={dates.move} />}
              {(view !== 3 || demo) && <section className="journey-tasks">
                <header><h2>{view === 3 ? "계약 전 확인할 일" : view === 4 ? "이사 준비 체크리스트" : "입주 후 체크리스트"}</h2>
                  <span className="journey-tag">{stageTasks[view].filter(task => checked.includes(task)).length}/{stageTasks[view].length}</span>
                </header>
                <div className="journey-checklist">
                  {stageTasks[view].map(task => <label key={task}><input type="checkbox" checked={checked.includes(task)} onChange={() => toggleTask(task)} />{task}</label>)}
                </div>
              </section>}
            </> : view === 3 && !demo ? null : emptyGuide}
            {(!demo || !selected) && movingQuoteLink}
            {typeof stageExtra === "function" ? null : stageExtra}
            </>}
            {/* 마이페이지(embedded)의 이사 준비·입주 후 관리에서는 하단 안내 카드를 숨깁니다. */}
            {!embedded && <>
              {(view !== 3 || demo) && <PolicyCard policy={protectionByStage[view]} />}
              {!demo && view >= 4 && <PolicyCard kind="moving" region={area?.city} />}
              {!demo && view === 5 && <PolicyCard kind="rent" region={area?.city} />}
            </>}
          </>}
          </div>
          {view === 2 && area && <CompareFooter confirmLabel="선택한 주거지로 주거지원 맞춤 분석" hasHomes={homes.length > 0} canAdd={canAddHome} picked={picked}
                confirmDisabled={!demo && picked && !canReviewHousingPolicy(picked.sourceKind)}
                addHint={homes.length >= MAX_COMPARE_HOMES ? `최대 ${MAX_COMPARE_HOMES}곳까지 비교할 수 있어요` : ""}
                onAdd={() => setAdding("new")} onConfirm={() => picked && selectHome(picked)} />}
          {/* 집 비교하기는 하단 버튼 두 개(CompareFooter)만 두고, 단계 이동은 왼쪽 단계 목록으로 한다. */}
          {view !== 2 && !mergedChecklist && <footer className="journey-actions journey-workspace-footer">
            <button className="journey-back" type="button" onClick={() => view === 6 ? goTo(2) : view === 3 ? goTo(6) : onBack()}><FiArrowLeft aria-hidden="true" />이전 화면</button>
            {view === 1 && !rankedFlow && <button type="button" onClick={() => goTo(2)}>주거지 비교하기</button>}
            {view === 6 && <button className="journey-primary" type="button" onClick={() => goTo(3)}>안전한 계약으로 이동</button>}
            {view === 3 && <><p>분석 및 체크리스트 확인은 실제 계약 체결 완료를 뜻하지 않습니다.</p><button className="journey-primary" type="button" onClick={onMyPage}>이사여정 마치고 마이페이지로</button></>}
          </footer>}
        </section>}
      </div>
      {moveCalendar && <ScheduleCalendarModal schedules={Array.isArray(plan.schedules) ? plan.schedules : []} initialEditor={moveCalendar}
        onClose={() => setMoveCalendar(null)} onChange={update => onUpdate(current => withSchedules(current, update))} />}
      <dialog ref={refindDialog} className="journey-confirm" aria-labelledby="journey-refind-title"
        onClick={event => { if (event.target === event.currentTarget) closeRefind(); }}>
        <h2 id="journey-refind-title">지역을 다시 찾겠습니까?</h2>
        <p>마루와 함께 저장된 이사 조건으로 동네를 다시 찾아요. 지금 고른 동네{region ? ` (${region})` : ""}는 새 동네를 저장하기 전까지 그대로 남아 있어요.</p>
        <div className="journey-actions">
          <button type="button" onClick={closeRefind}>아니요</button>
          <button className="journey-primary" type="button" onClick={confirmRefind} autoFocus>예</button>
        </div>
      </dialog>
    </section>
  );
}
