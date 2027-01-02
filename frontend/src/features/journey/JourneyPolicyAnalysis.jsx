import { apiRequest, getServerSession } from "../../utils/apiClient";
import { NOTIFICATIONS_CHANGED_EVENT } from "../notifications/notificationInbox";
import React, { useEffect, useId, useRef, useState } from "react";
import Skeleton from "../../components/Skeleton";
import { filterPolicies, safeExternalUrl } from "../../data/policyLibraryUtils";
import { analyzeJourneyOffer, analyzeSavedHome, runJourneyEffect } from "./journeyOfferClient.js";
import { askPolicyQuestion, policyNoticeId, policyRagErrorMessage } from "./policyRagClient.js";
import "./JourneyPolicyAnalysis.css";
import PolicyCostEstimate from "./PolicyCostEstimate";
import { amount, policyCosts } from "./policyCosts.js";

// Isolated interaction examples, never interpreted as retrieved or eligible policies.
const examples = [
  { id: "preview-rent", title: "월세 지원 정책 A", category: "월세 지원", benefit: "월 20만 원 · 최대 12개월", status: "조합 가능", monthly: 20, months: 12, group: "rent", eligibility: "예시에서는 연령·소득·무주택·주택 기준을 충족한 것으로 가정합니다.", evidence: "공고의 지원 대상·대상 주택 기준에 대한 근거가 이곳에 표시됩니다." },
  { id: "preview-moving", title: "이사비 지원 정책 B", category: "이사비 지원", benefit: "이사비 30만 원 · 1회", status: "조합 가능", once: 30, eligibility: "예시에서는 전입 및 이사비 증빙 조건을 충족한 것으로 가정합니다.", evidence: "함께 선택한 월세 지원과 중복 수급이 가능한 것으로 가정한 예시입니다." },
  { id: "preview-alternative", title: "월세 지원 정책 C", category: "월세 지원", benefit: "월 15만 원 · 최대 10개월", status: "대안 비교", monthly: 15, months: 10, group: "rent", eligibility: "정책 A와 동일한 목적의 지원으로, 둘 중 하나만 선택하는 예시입니다.", evidence: "중복 수급 제한 조항이 확인되면 선택 전에 안내합니다." },
  { id: "preview-check", title: "보증료 지원 정책 D", category: "보증료 지원", benefit: "지원액 확인 필요", status: "추가 확인", eligibility: "보증 가입 여부와 납부한 보증료를 확인해야 합니다.", evidence: "부족한 정보와 추가로 확인할 증빙이 이곳에 표시됩니다." },
];
const money = value => typeof value === "number" && Number.isFinite(value) && value >= 0 ? `${value.toLocaleString("ko-KR", { maximumFractionDigits: 4 })}만 원` : "확인 필요";

function PolicyQuestionPanel({ policy, initialQuestion, saved, remember }) {
  const questionId = useId();
  const pending = useRef(null);
  const [question, setQuestion] = useState(saved?.question ?? initialQuestion ?? "");
  const [answer, setAnswer] = useState({ loading: false, result: saved?.result || null, error: "" });

  useEffect(() => () => {
    pending.current?.abort();
    pending.current = null;
  }, []);

  async function submit(event) {
    event.preventDefault();
    if (pending.current || !question.trim()) return;
    const controller = new AbortController();
    pending.current = controller;
    const timeout = setTimeout(() => controller.abort(), 320000);
    setAnswer({ loading: true, result: null, error: "" });
    remember({ question });
    try {
      const result = await askPolicyQuestion({ policyId: policy.id, question, signal: controller.signal });
      if (pending.current === controller) {
        setAnswer({ loading: false, result, error: "" });
        remember({ question, result });
      }
    } catch (error) {
      if (pending.current === controller) {
        setAnswer({ loading: false, result: null, error: policyRagErrorMessage(error) });
      }
    } finally {
      clearTimeout(timeout);
      if (pending.current === controller) pending.current = null;
    }
  }

  const result = answer.result;
  const refs = new Map(result?.sources.map(source => [source.id, source]) ?? []);
  return <section className="jpa-rag" aria-label={`${policy.title} 공고 질문`}>
    <h4>이 공고에 질문하기</h4>
    <p>공고 문서의 지원 조건과 제출 서류를 찾아 설명해요. 개인의 지원 자격을 확정하는 답변은 아니에요.</p>
    <form onSubmit={submit} aria-busy={answer.loading}>
      <label htmlFor={questionId}>궁금한 내용</label>
      <textarea id={questionId} value={question} maxLength={500} required rows={3}
        disabled={answer.loading} placeholder="예: 대학생이 제출할 서류는 무엇인가요?"
        onChange={event => setQuestion(event.target.value)} onBlur={() => {
          if (question !== (saved?.question ?? initialQuestion ?? "")) remember({ question });
        }} />
      <div className="jpa-rag-actions"><span>{question.length}/500</span>
        {answer.loading && <button type="button" onClick={() => pending.current?.abort()}>대기 중단</button>}
        <button type="submit" disabled={answer.loading || !question.trim()}>{answer.loading ? "공고를 확인하는 중…" : "공고에 질문하기"}</button>
      </div>
    </form>
    {answer.loading && <p role="status">문서를 검색하고 답변을 준비하고 있어요. 질문을 다시 전송하지 않아도 됩니다.</p>}
    {answer.error && <p role="alert">{answer.error}</p>}
    {result && <div className="jpa-rag-answer" role="status">
      <p>{result.message}</p>
      {result.status === "needs_input" && <p>신청 계층을 포함해 질문을 다시 입력해 주세요.</p>}
      {result.claims.length > 0 && <ul>{result.claims.map((claim, index) => {
        const source = refs.get(claim.source_id);
        return <li key={`${claim.source_id}-${index}`}><p>{claim.sentence}</p>
          <details><summary>{source.page}쪽 근거 확인</summary><blockquote>{source.quote}</blockquote></details>
        </li>;
      })}</ul>}
    </div>}
  </section>;
}

export default function JourneyPolicyAnalysis(props) {
  const [started, setStarted] = useState(!!props.taskDetail?.started);
  if (props.taskDetail?.completed) return <section className="jpa" role="status">
    <h2>관심 정책을 저장했어요</h2><p>마이페이지에서 저장한 정책을 확인할 수 있어요.</p>
    <button type="button" onClick={() => props.onTaskDetail({ started: true })}>새 정책 분석 시작</button>
  </section>;
  return <>
    {props.agentRequest?.text && <p className="journey-meta">요청한 내용 · {props.agentRequest.text}</p>}
    {props.home && !props.demo && !started
      ? <section className="jpa"><h2>선택한 집의 정책 분석</h2><p>{props.home.title}</p>
        <button type="button" className="journey-primary" onClick={() => { setStarted(true); props.onTaskDetail?.({ started: true }); }}>이 집으로 받을 수 있는 정책 분석하기</button></section>
      : <PolicyResults key={JSON.stringify([props.home?.id, props.taskId])} {...props} />}
  </>;
}

function PolicyResults({ home, area, conditions, demo, savePending, onChooseHome, onConditions, agentRequest, taskDetail, onTaskDetail, taskId, onSaveReceipt }) {
  const [preview, setPreview] = useState(false);
  const [request, setRequest] = useState(0);
  const [state, setState] = useState({ loading: Boolean(home), items: [], error: "" });
  const [chosen, setChosen] = useState(Object.keys(taskDetail?.policies || {}));
  const [saving, setSaving] = useState(false);
  const [filter, setFilter] = useState("전체");
  const [message, setMessage] = useState("");
  const [comparisons, setComparisons] = useState([]);
  const [assumptions, setAssumptions] = useState({});
  const personalized = Boolean(home && !demo && home.sourceKind !== "SAMPLE");
  const waitingForSave = personalized && !home.agentOffer && savePending;

  useEffect(() => {
    if (!home || preview) return;
    if (waitingForSave) {
      setState({ loading: true, items: [], error: "" });
      return;
    }
    const controller = new AbortController();
    let active = true;
    const timeout = setTimeout(() => controller.abort(), 30000);
    setState({ loading: true, items: [], error: "" });
    if (personalized) {
      const analyze = home.agentOffer ? analyzeJourneyOffer : analyzeSavedHome;
      runJourneyEffect(controller.signal, () => analyze(home, controller.signal, undefined, agentRequest))
        .then(items => {
          if (!active) return;
          setState({ loading: false, items, error: "" });
          onTaskDetail?.({ policyLabels: items.map(item => item.title) }, { passive: true });
        })
        .catch(error => { if (active) setState({ loading: false, items: [], error: error.message }); })
        .finally(() => clearTimeout(timeout));
      return () => { active = false; clearTimeout(timeout); controller.abort(); };
    }
    fetch("/api/housing-policies/library", { signal: controller.signal, headers: { Accept: "application/json" } })
      .then(async response => {
        if (!response.ok) throw new Error("response");
        const data = await response.json();
        if (!Array.isArray(data.items)) throw new Error("format");
        // Library candidates only: this API does not return RAG eligibility or benefits.
        const items = filterPolicies(data.items.filter(item => item && typeof item.id === "string" && !item.example), { region: area?.city || "전체 지역" });
        if (active) setState({ loading: false, items, error: "" });
      })
      .catch(() => { if (active) setState({ loading: false, items: [], error: "정책 자료를 불러오지 못했어요. 연결을 확인하고 다시 시도해 주세요." }); })
      .finally(() => clearTimeout(timeout));
    return () => { active = false; clearTimeout(timeout); controller.abort(); };
  }, [home, area?.city, request, preview, personalized, waitingForSave, agentRequest]);

  const items = preview ? examples : state.items;
  const selected = items.filter(item => chosen.includes(item.id));
  const policyLinks = items.filter(item => item.eligibilityCode !== "ineligible")
    .map(item => ({ ...item, url: safeExternalUrl(item.originalUrl) })).filter(item => item.url);
  const visible = items.filter(item => filter !== "추가 확인" || (!preview && !personalized) || item.status === "추가 확인");
  const monthly = selected.reduce((sum, item) => sum + (preview ? item.monthly || 0 : 0), 0);
  const once = selected.reduce((sum, item) => sum + (preview ? item.once || 0 : 0), 0);
  const total = selected.reduce((sum, item) => sum + (preview ? (item.monthly || 0) * (item.months || 0) + (item.once || 0) : 0), 0);
  const rent = preview ? 50 : home?.rent;
  const maintenance = preview ? 8 : home?.maintenance;
  const base = Number.isFinite(rent) && Number.isFinite(maintenance) ? rent + maintenance : null;
  const toWon = value => Number.isFinite(value) ? amount(Math.round(value * 10000)) : null;
  const cost = policyCosts(selected, toWon(rent), toWon(maintenance), assumptions);
  function changeAssumption(id, key, value) {
    setAssumptions(previous => ({ ...previous, [id]: { ...previous[id], [key]: value } }));
  }
  const inputRows = [
    ["연령", conditions?.birthDate?.y ? "생년 정보 입력됨" : "확인 필요"],
    ["소득", conditions?.income ? "동의한 소득 정보 있음" : "확인 필요"],
    ["주택 소유", conditions?.homeless === "yes" ? "무주택으로 응답" : conditions?.homeless === "no" ? "주택 소유로 응답" : "확인 필요"],
    ["선택한 집 보증금", home ? money(home.deposit) : "주거지 선택 필요"],
  ];
  function changePreview() {
    setPreview(value => !value); setChosen(preview ? Object.keys(taskDetail?.policies || {}) : []); setComparisons([]); setFilter("전체"); setMessage("");
  }
  function keepCombination() {
    const figures = preview ? { monthly, once, total, after: Math.max(0, base - monthly) }
      : { monthly: cost.monthly / 10000, once: cost.once / 10000, total: cost.total / 10000, after: cost.after / 10000 };
    const ids = selected.map(item => item.id).sort();
    const key = JSON.stringify([ids, figures, cost.assumed]);
    if (comparisons.some(item => item.key === key)) {
      setMessage("같은 정책과 예상액이 이미 비교표에 있어요.");
      return;
    }
    setComparisons(values => [...values, { key, names: selected.map(item => item.title), ...figures, assumed: !preview && cost.assumed }]);
    setMessage("현재 조합을 아래 비교표에 담았어요. 선택을 바꿔 다른 조합도 비교해 보세요.");
  }
  function toggle(item) {
    if (preview && item.group && !chosen.includes(item.id)) {
      const conflict = selected.find(other => other.group === item.group);
      if (conflict) { setMessage(`‘${conflict.title}’ 선택을 해제하면 ‘${item.title}’ 선택이 가능해요. 이 예시의 두 월세 지원은 함께 받을 수 없습니다.`); return; }
    }
    const next = chosen.includes(item.id) ? chosen.filter(id => id !== item.id) : [...chosen, item.id];
    setMessage(""); setChosen(next);
    if (!preview) onTaskDetail?.({ started: true, label: items.find(p => next.includes(p.id))?.title || home?.title || "정책 검토",
      policies: Object.fromEntries(items.filter(p => next.includes(p.id)).map(p => [p.id, p.title])) });
  }

  async function saveChosen() {
    if (saving || !selected.length) return;
    setSaving(true);
    const token = getServerSession()?.token;
    try {
      const ids = selected.map(p => p.id);
      await apiRequest("/api/my/state/savedPolicies/append", { method: "PUT", body: JSON.stringify(ids) });
      window.dispatchEvent(new Event(NOTIFICATIONS_CHANGED_EVENT));
      if (!token || token !== getServerSession()?.token) return;
      onSaveReceipt(ids, Object.fromEntries(selected.map(p => [p.id, p.title])));
      setMessage("관심 정책을 저장했어요. 총괄에서 DB 저장 결과를 확인합니다.");
    } catch {
      setMessage("관심 정책을 저장하지 못했어요. 검토하던 작업은 유지됩니다.");
    } finally { setSaving(false); }
  }

  return <section className="jpa" aria-label="선택한 주거지 정책 분석">
    <div className="jpa-intro"><div><span className="jpa-eyebrow">내 집에 맞는 지원 조합</span><h2>이 집에서 받을 수 있는 지원</h2><p>나와 선택한 집의 조건을 함께 확인하고, 받을 수 있는 지원을 조합해 보세요.</p></div><button type="button" onClick={changePreview}>{preview ? "실제 자료로 돌아가기" : "지원 조합 예시 보기"}</button></div>
    {preview && <div className="jpa-banner" role="status"><strong>화면 체험용 가상 시나리오</strong><span>정책 A~D와 지원액·자격·중복 수급 조건은 모두 가상입니다. 월세 50만 원 + 관리비 8만 원을 가정하며, 선택한 매물의 실제 분석 결과가 아닙니다.</span></div>}
    {!preview && home?.sourceKind === "RENTAL_TRANSACTION" && <div className="jpa-banner" role="status"><strong>과거 실거래 사례</strong><span>{personalized ? "기록된 보증금과 월세로 정책 조건을 미리 검토해요." : "선택한 집의 지역에 해당하는 정책 공고를 보여드려요."} 현재 입주 가능 여부와 실제 계약 금액은 별도로 확인해 주세요.</span></div>}
    {!preview && home?.sourceKind === "SAMPLE" && <div className="jpa-banner" role="status"><strong>예시 매물</strong><span>정책을 확인하려면 실거래 사례나 직접 등록한 매물을 선택해 주세요.</span></div>}
    <div className="jpa-inputs"><dl>{inputRows.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl><div><button type="button" onClick={onConditions}>마루와 조건 확인</button></div></div>
    <div className="jpa-layout">
      <div className="jpa-results">
        <header className="jpa-results-heading"><div><h3>{preview ? "지원 조합 시뮬레이션" : "내 주거지 지원 분석"}</h3><p>{preview ? "정책을 여러 개 선택해 비용 변화를 살펴보세요." : personalized ? "선택한 집과 내 기본정보를 공고에 명시된 조건과 비교한 결과예요." : "선택한 주거지의 지역 정책을 모아, 지원 조건을 함께 확인합니다."}</p></div>{!preview && home && <button type="button" disabled={state.loading} onClick={() => { setChosen([]); setRequest(value => value + 1); }}>{state.loading ? "불러오는 중…" : "자료 다시 확인"}</button>}</header>
        <div className="jpa-tabs" role="group" aria-label="정책 확인 상태">{["전체", "추가 확인"].map(value => <button type="button" key={value} aria-pressed={filter === value} onClick={() => setFilter(value)}>{value}<span>{value === "전체" ? items.length : preview || personalized ? items.filter(item => item.status === "추가 확인").length : items.length}</span></button>)}</div>
        {!home && !preview ? <div className="jpa-empty"><h3>먼저 분석할 집을 선택해 주세요</h3><p>1단계에서 선택한 매물의 보증금·월세와 나의 조건을 함께 분석합니다.</p><button type="button" onClick={onChooseHome}>주거지 비교로 이동</button></div> : !preview && state.loading ? <Skeleton variant="policyCard" className="jpa-loading" showLabel label={waitingForSave ? "선택한 집을 저장하고 있어요" : personalized ? "정책 에이전트가 공고 조건을 비교하고 있어요" : "주거지의 지역 정책을 불러오고 있어요"} /> : !preview && (state.error || !items.length) ? <div className="jpa-empty" role={state.error ? "alert" : "status"}><span className="jpa-eyebrow">분석 결과 대기</span><h3>{state.error ? "자료 연결을 확인해 주세요" : personalized ? "조건에 맞는 정책 후보가 없어요" : "아직 도착한 정책 분석이 없어요"}</h3><p>{state.error || (personalized ? "현재 수집한 공고에서 지역·접수 일정과 공식 근거를 확인할 수 있는 후보를 찾지 못했어요." : "현재 확인할 수 있는 지역 공고가 없어요.")}</p><button type="button" onClick={changePreview}>지원 조합 예시 살펴보기</button></div> : visible.map(item => {
          const needsCheck = !preview || item.status === "추가 확인";
          const url = safeExternalUrl(item.originalUrl);
          return <article className="jpa-policy" key={item.id} data-selected={chosen.includes(item.id)}>
            <div className="jpa-policy-meta"><span>{item.category || "주거 지원"}</span><span>{preview || personalized ? item.status : "자격·중복 수급 확인 필요"}</span></div>
            <div className="jpa-policy-title"><h3>{item.title}</h3><strong>{item.benefit || "지원 내용 확인 필요"}</strong></div>
            <p>{preview || personalized ? item.eligibility : "지역 기준으로 불러온 후보 자료입니다. 선택한 매물과 사용자에 대한 지원 자격은 아직 판정되지 않았습니다."}</p>
            <div className="jpa-policy-actions"><details><summary>조건과 판단 근거</summary><dl>{[["지원 대상", item.eligibility], ["지원 내용", item.benefit], ["함께 받을 수 있는지", preview ? item.evidence : ({ allowed: "중복 수급 가능", exclusive: "중복 수급 불가" }[item.stacking] || "중복 수급 확인 필요")], ["신청 기간", item.period], ["필요 서류", item.documents]].map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value || (preview ? "가상 시나리오" : "공고 확인 필요")}</dd></div>)}</dl>{url && <a href={url} target="_blank" rel="noopener noreferrer">공식 공고 원문 보기</a>}</details><label className="jpa-policy-choice" data-selected={chosen.includes(item.id)} data-disabled={preview && needsCheck}><input type="checkbox" aria-label={`${item.title} ${preview ? "조합 선택" : "검토 선택"}`} checked={chosen.includes(item.id)} disabled={preview && needsCheck} onChange={() => toggle(item)} /><span>{preview && needsCheck ? "정보 확인 필요" : chosen.includes(item.id) ? "선택됨" : preview ? "조합에 포함" : "검토에 포함"}</span></label></div>
            {!preview && chosen.includes(item.id) && (policyNoticeId(item.id)
              ? <PolicyQuestionPanel key={`${home?.id}:${item.id}`} policy={item} initialQuestion={agentRequest?.text}
                saved={taskDetail?.questions?.[item.id]} remember={entry => onTaskDetail?.(detail => ({
                  questions: { ...detail.questions, [item.id]: entry },
                }), { passive: true })} />
              : <p className="jpa-footnote">현재 문서 질문은 LH 공고를 지원해요. 이 정책의 상세 조건은 공식 원문에서 확인해 주세요.</p>)}
          </article>;
        })}
        <p className="jpa-footnote">{preview ? "예시의 ‘조합 가능’은 가정된 상태입니다. 실제 결과에는 공고 기준일·근거·중복 수급 조건이 필요합니다." : "공고의 지원 조건과 실제 계약 금액을 확인해 주세요. 예상액은 신청 결과에 따라 달라질 수 있어요."}</p>
      </div>
      <aside className="jpa-scenario" aria-label="선택한 지원 조합">
        <span className="jpa-eyebrow">{preview ? "가상 비용 비교" : "나의 지원 조합"}</span>
        <h3>지원 후, 얼마나 달라질까요?</h3>
        {preview ? <>
          <dl className="jpa-cost">
            <div><dt>예시 지원 전</dt><dd>{money(base)}</dd></div>
            <div><dt>예시 지원 후</dt><dd>{money(Math.max(0, base - monthly))}</dd></div>
          </dl>
          <dl className="jpa-savings">
            <div><dt>매달 줄어드는 비용</dt><dd>{money(monthly)}</dd></div>
            <div><dt>일회성 지원</dt><dd>{money(once)}</dd></div>
            <div><dt>지원기간 전체 합계</dt><dd>{money(total)}</dd></div>
          </dl>
        </> : <PolicyCostEstimate cost={cost} selected={selected} base={toWon(base)} rent={toWon(rent)} maintenance={toWon(maintenance)}
          assumptions={assumptions} onChange={changeAssumption} loading={state.loading} error={state.error} />}
        {!preview && !state.loading && !state.error && <section className="jpa-policy-links" aria-label="지원 정책 공고">
          <h4>지원 정책 공고</h4>
          {policyLinks.length ? <ul>{policyLinks.map(item => <li key={item.id}>
            <a href={item.url} target="_blank" rel="noopener noreferrer">{item.title}</a>
            <small>{item.status || "자격 확인 필요"}</small>
          </li>)}</ul> : <p>확인할 수 있는 공고 링크가 없어요.</p>}
        </section>}
        <div className="jpa-selection"><h4>{preview ? "선택한 조합" : "검토할 정책"} <span>{selected.length}</span></h4>
          {selected.length ? <ul>{selected.map(item => <li key={item.id}><div><strong>{item.title}</strong>
            <small>{preview ? item.benefit : item.status || "자격 확인 필요"}</small></div>
            <button type="button" aria-label={`${item.title} 선택 해제`} onClick={() => toggle(item)}>×</button></li>)}</ul>
            : <p>왼쪽에서 정책을 선택하면 이곳에서 함께 비교할 수 있어요.</p>}
        </div>
        {!preview && personalized && taskId && <button type="button" disabled={saving || !selected.length} onClick={saveChosen}>관심 정책으로 저장</button>}
        <button className="jpa-keep-combination" type="button"
          disabled={!selected.length || comparisons.length >= 3 || (!preview && (cost.total === null || cost.after === null))}
          onClick={keepCombination}>{comparisons.length >= 3 ? "비교는 최대 3개까지" : "현재 조합 비교에 담기"}</button>
        <p className="jpa-combination-note" role="status">{message || (preview ? "동일 목적의 월세 지원은 하나만 선택할 수 있는 예시입니다." : "")}</p>
      </aside>
    </div>
    {comparisons.length > 0 && <section className="jpa-compare" aria-label="지원 조합 비교">
      <header><div><span className="jpa-eyebrow">{preview ? "가상 시나리오" : "선택한 집 기준 예상액"}</span><h3>어떤 조합이 나에게 맞을까요?</h3><p>월 지원과 일회성 지원을 구분해 비교하세요. 현재 화면에서만 유지됩니다.</p></div><button type="button" onClick={() => { setComparisons([]); setMessage(""); }}>비교 비우기</button></header>
      <div className="jpa-compare-scroll" tabIndex={0} role="region" aria-label="지원 조합 비교표, 좁은 화면에서 가로 스크롤"><table><caption>조합별 지원 후 주거비와 예상 지원액</caption><thead><tr><th scope="col">비교 기준</th><th scope="col">지원 전</th>{comparisons.map((item, index) => <th scope="col" key={item.key}>조합 {index + 1}{item.assumed && " (가정값)"}<button type="button" aria-label={`조합 ${index + 1} 비교에서 제거`} onClick={() => setComparisons(values => values.filter(other => other !== item))}>×</button></th>)}</tr></thead><tbody>
        <tr><th scope="row">선택한 정책</th><td>없음</td>{comparisons.map(item => <td key={item.key}>{item.names.join(" + ")}</td>)}</tr>
        <tr><th scope="row">월세 + 관리비</th><td>{money(base)}</td>{comparisons.map(item => <td key={item.key}><strong>{money(item.after)}</strong></td>)}</tr>
        <tr><th scope="row">매달 줄어드는 비용</th><td>—</td>{comparisons.map(item => <td key={item.key}>{money(item.monthly)}</td>)}</tr>
        <tr><th scope="row">일회성 지원</th><td>—</td>{comparisons.map(item => <td key={item.key}>{money(item.once)}</td>)}</tr>
        <tr><th scope="row">지원기간 전체 합계</th><td>—</td>{comparisons.map(item => <td key={item.key}>{money(item.total)}</td>)}</tr>
      </tbody></table></div>
    </section>}
  </section>;
}
