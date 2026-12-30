// 마이페이지 '관심 정책': 주거지원 정책에서 책갈피(저장)를 누른 정책만 모아 보여 줍니다.
// 저장할 때 남긴 요약으로 바로 그리고, 정책 자료 API가 응답하면 최신 상태로 바꿉니다.
import React, { useEffect, useMemo, useState } from "react";
import {
  FaArrowRight, FaBookmark, FaBuilding, FaCalendarAlt, FaChevronDown, FaExternalLinkAlt, FaInfoCircle, FaMapMarkerAlt, FaRegBookmark, FaSyncAlt,
} from "react-icons/fa";
import MyEmptyState from "./MyEmptyState";
import { policyDeadlines, safeExternalUrl } from "../../data/policyLibraryUtils";
import { loadUserState } from "../../utils/userStateSync";
import {
  cacheSavedPolicyIds, policySourceLabel, policyStatusGroup, readPolicySnapshots, readSavedPolicyIds, restorePolicySnapshot, writeSavedPolicies,
} from "../policies/savedPolicies";
import "../../styles/saved-policies.css";

const groups = [
  ["all", "전체"],
  ["open", "신청 가능"],
  ["upcoming", "접수 예정"],
  ["closed", "마감·확인 필요"],
];
const groupOf = (policy) => {
  const group = policyStatusGroup(policy.status);
  return group === "check" ? "closed" : group;
};

function DeadlineAction({ policy, lookupReady, schedules, confirmedSchedules, onAdd }) {
  const [chosenDate, setChosenDate] = useState("");
  const deadlines = policyDeadlines(policy);
  if (!deadlines.length) return <span className="sp-origin-note">확정된 신청 마감일이 없어요.</span>;
  const selected = deadlines.length === 1 ? deadlines[0] : deadlines.find(item => item.date === chosenDate);
  const id = selected && `policy-deadline:${policy.id}:${selected.date}`;
  const added = schedules.some(item => item.id === id);
  const confirmed = confirmedSchedules.some(item => item.id === id);
  function add() {
    if (!selected || added || !lookupReady) return;
    const name = policy.title.trim();
    const title = name.length > 34 ? name.slice(0, 33) + "…" : name;
    onAdd({
      id, title: `${title} 신청 마감`, date: selected.date, time: "", endTime: "", endDate: "", color: "sage",
      memo: [name, selected.label].filter(Boolean).join(" · ").slice(0, 300),
    });
  }
  return <>
    {deadlines.length > 1 && (
      <select className="sp-deadline-select" aria-label={`${policy.title} 신청 마감일 선택`}
        value={selected?.date ?? ""} onChange={event => setChosenDate(event.target.value)}>
        <option value="">마감일 선택</option>
        {deadlines.map(({ date, label }) => <option key={date} value={date}>{label ? `${date} · ${label}` : date}</option>)}
      </select>
    )}
    <button type="button" className="sp-more my-btn-own" disabled={!lookupReady || !selected || added} onClick={add}>
      <FaCalendarAlt aria-hidden="true" />
      <span aria-live="polite">{added ? (confirmed ? "캘린더에 담김" : "캘린더 저장 대기 중") : "마감일 캘린더에 담기"}</span>
    </button>
    {policy.origin === "snapshot" && <span className="sp-origin-note">저장 당시 신청 기간 기준</span>}
  </>;
}

export default function SavedPolicies({ onNavigate, schedules, confirmedSchedules, onAddSchedule, taskReceipts }) {
  const [ids, setIds] = useState(readSavedPolicyIds);
  const [idsState, setIdsState] = useState("loading");
  const [idsAttempt, setIdsAttempt] = useState(0);
  const [snapshots, setSnapshots] = useState(readPolicySnapshots);
  const [library, setLibrary] = useState(null);
  const [libraryState, setLibraryState] = useState("loading");
  const [reload, setReload] = useState(0);
  const [filter, setFilter] = useState("all");
  const [sort, setSort] = useState("saved");
  const [openId, setOpenId] = useState(null);
  const [undo, setUndo] = useState(null);

  useEffect(() => {
    let active = true;
    loadUserState("savedPolicies")
      .then((value) => {
        if (!active) return;
        if (value !== null && (!Array.isArray(value) || !value.every(id => typeof id === "string"))) {
          throw new Error("Invalid saved policy list");
        }
        const confirmedIds = value ?? [];
        setIds(confirmedIds);
        cacheSavedPolicyIds(confirmedIds);
        setIdsState("ready");
      })
      .catch(() => { if (active) setIdsState("error"); });
    return () => { active = false; };
  }, [idsAttempt]);

  function retryIds() {
    setIdsState("loading");
    setIdsAttempt(value => value + 1);
  }

  // 저장 목록이 비어 있다가 생겼을 때(또는 '다시 확인')만 정책 자료를 다시 불러옵니다.
  const hasSaved = ids.length > 0;
  useEffect(() => {
    if (!hasSaved) return undefined;
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 100000);
    let active = true;
    setLibraryState("loading");
    fetch("/api/housing-policies/library", { signal: controller.signal, headers: { Accept: "application/json" } })
      .then(async (response) => {
        if (!response.ok) throw new Error("server");
        const data = await response.json();
        if (!Array.isArray(data.items)) throw new Error("format");
        if (active) { setLibrary(data.items); setLibraryState("ready"); }
      })
      .catch(() => { if (active) setLibraryState("error"); })
      .finally(() => window.clearTimeout(timeout));
    return () => { active = false; window.clearTimeout(timeout); controller.abort(); };
  }, [hasSaved, reload]);

  useEffect(() => {
    if (!undo) return undefined;
    const timer = window.setTimeout(() => setUndo(null), 6000);
    return () => window.clearTimeout(timer);
  }, [undo]);

  // 저장한 순서(먼저 저장한 것이 앞)를 기준으로 최신 자료 → 저장 당시 요약 → 정보 없음 순으로 채웁니다.
  const policies = useMemo(() => ids.map((id, order) => {
    const fresh = library?.find((item) => item.id === id);
    const snapshot = snapshots[id];
    if (fresh) return { ...fresh, savedAt: snapshot?.savedAt, order, origin: "live" };
    if (snapshot) return { ...snapshot, order, origin: "snapshot" };
    const receipt = Object.values(taskReceipts || {}).find(entry => entry.titles?.[id]);
    if (receipt) return { id, title: receipt.titles[id], order, origin: "snapshot", savedAt: Date.parse(receipt.savedAt) };
    return { id, order, origin: "missing", title: "정책 정보를 불러오지 못했어요" };
  }), [ids, library, snapshots, taskReceipts]);

  const counts = useMemo(() => {
    const result = { all: policies.length, open: 0, upcoming: 0, closed: 0 };
    policies.forEach((policy) => { result[groupOf(policy)] += 1; });
    return result;
  }, [policies]);

  const visible = useMemo(() => policies
    .filter((policy) => filter === "all" || groupOf(policy) === filter)
    .sort((a, b) => (sort === "title"
      ? (a.title || "").localeCompare(b.title || "", "ko")
      : (b.savedAt ?? b.order) - (a.savedAt ?? a.order) || b.order - a.order)),
  [policies, filter, sort]);

  function remove(policy) {
    const next = ids.filter((id) => id !== policy.id);
    const snapshot = snapshots[policy.id] ?? (policy.origin !== "missing" ? policy : null);
    writeSavedPolicies(next);
    setIds(next);
    setSnapshots(readPolicySnapshots());
    if (openId === policy.id) setOpenId(null);
    setUndo({ id: policy.id, index: ids.indexOf(policy.id), snapshot, title: policy.title });
  }

  function restore() {
    if (!undo) return;
    const next = [...ids];
    next.splice(Math.min(undo.index, next.length), 0, undo.id);
    writeSavedPolicies(next);
    if (undo.snapshot) restorePolicySnapshot({ ...undo.snapshot, id: undo.id });
    setIds(next);
    setSnapshots(readPolicySnapshots());
    setUndo(null);
  }

  const toast = undo && (
    <div className="sp-toast" role="status">
      <span>‘{undo.title}’을(를) 관심 정책에서 뺐어요.</span>
      <button type="button" className="my-btn-own" onClick={restore}>되돌리기</button>
    </div>
  );

  if (!ids.length && idsState === "loading") {
    return <div className="favorite-skeleton" role="status" aria-busy="true" aria-label="관심 정책 확인 중" />;
  }
  if (!ids.length && idsState === "error") {
    return <MyEmptyState card tone="error" icon={FaInfoCircle} title="관심 정책 목록을 불러오지 못했어요"
      description="다시 불러와 저장한 정책을 확인해 주세요." actionLabel="다시 불러오기" onAction={retryIds} />;
  }
  if (!ids.length) {
    return (
      <>
        <MyEmptyState
          card
          icon={FaRegBookmark}
          title="아직 관심 표시한 정책이 없어요"
          description="주거지원 정책에서 책갈피를 눌러 두면 신청 상태와 기간을 여기서 한눈에 확인할 수 있어요."
          actionLabel="주거지원 정책 찾아보기"
          onAction={() => onNavigate?.("support")}
        />
        {toast}
      </>
    );
  }

  return (
    <section className="saved-policies">
      {idsState === "error" && <div className="sp-sync warn" role="alert">
        관심 정책 목록을 불러오지 못해 마지막으로 확인한 목록을 보여 드려요.
        <button type="button" className="my-btn-own" onClick={retryIds}>다시 불러오기</button>
      </div>}
      {idsState === "loading" && <span className="sp-sync" role="status">저장한 정책 목록을 확인하고 있어요.</span>}
      <header className="sp-head">
        <p>신청 상태와 기간은 각 기관 자료 기준이에요. 신청 전에 공고 원문을 꼭 확인해 주세요.</p>
        <button type="button" className="sp-find my-btn-own" onClick={() => onNavigate?.("support")}>
          정책 더 찾아보기 <FaArrowRight aria-hidden="true" />
        </button>
      </header>

      <div className="sp-stats" role="tablist" aria-label="신청 상태로 보기">
        {groups.map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={filter === key}
            className={`sp-stat sp-stat-${key} my-btn-own${filter === key ? " active" : ""}`}
            onClick={() => setFilter(key)}
          >
            <span className="sp-stat-label">{key !== "all" && <i aria-hidden="true" />}{label}</span>
            <strong>{counts[key]}<small>건</small></strong>
          </button>
        ))}
      </div>

      <div className="sp-toolbar">
        {libraryState === "loading" && <span className="sp-sync"><FaSyncAlt className="sp-spin" aria-hidden="true" /> 최신 신청 상태를 확인하고 있어요</span>}
        {libraryState === "error" && (
          <span className="sp-sync warn">
            <FaInfoCircle aria-hidden="true" /> 최신 자료를 불러오지 못해 저장 당시 정보로 보여 드려요.
            <button type="button" className="my-btn-own" onClick={() => setReload((value) => value + 1)}>다시 확인</button>
          </span>
        )}
        {libraryState === "ready" && <span className="sp-sync ok">최신 자료 기준으로 표시하고 있어요</span>}
        <label>
          <span className="sp-sr-only">정렬</span>
          <select value={sort} onChange={(event) => setSort(event.target.value)}>
            <option value="saved">최근 저장순</option>
            <option value="title">가나다순</option>
          </select>
        </label>
      </div>

      {visible.length ? (
        <ul className="sp-list">
          {visible.map((policy) => {
            const group = policyStatusGroup(policy.status);
            const url = safeExternalUrl(policy.originalUrl);
            const open = openId === policy.id;
            const organization = policy.organization || policySourceLabel(policy.source);
            // 요약 줄에 이미 보인 지원 내용은 빼고, 요약에 안 나온 정책 소개만 덧붙입니다.
            const details = [["지원 대상", policy.eligibility], ["신청 방법", policy.applicationMethod], ["제출 서류", policy.documents], ["정책 소개", policy.benefit ? policy.description : ""]]
              .filter(([, value]) => value);
            return (
              <li key={policy.id} className={`sp-card${policy.origin === "missing" ? " missing" : ""}`}>
                <div className="sp-card-top">
                  <div className="sp-tags">
                    {policy.category && <span className="sp-category">{policy.category}</span>}
                    {policy.origin !== "missing" && <span className={`sp-status ${group}`}><i aria-hidden="true" />{policy.status || "공고 확인"}</span>}
                    {policy.example && <span className="sp-example">예시</span>}
                  </div>
                  <button type="button" className="sp-unsave my-btn-own" disabled={idsState !== "ready"} onClick={() => remove(policy)} aria-label={`${policy.title} 관심 정책에서 빼기`} title="관심 정책에서 빼기">
                    <FaBookmark aria-hidden="true" />
                  </button>
                </div>
                <h3>{policy.title}</h3>
                {policy.origin === "missing" ? (
                  <p className="sp-summary">저장한 뒤 자료가 바뀌었거나 아직 불러오는 중이에요. 더 이상 필요 없다면 책갈피를 눌러 빼 주세요.</p>
                ) : (
                  <p className="sp-summary">{policy.benefit || policy.description || "지원 내용은 공고 원문에서 확인해 주세요."}</p>
                )}
                {policy.origin !== "missing" && (
                  <ul className="sp-meta">
                    <li><FaMapMarkerAlt aria-hidden="true" />{policy.region || "지역 확인"}</li>
                    {organization && <li><FaBuilding aria-hidden="true" />{organization}</li>}
                    <li><FaCalendarAlt aria-hidden="true" />{policy.period || "기간은 공고에서 확인"}</li>
                  </ul>
                )}
                {policy.origin !== "missing" && (
                  <div className="sp-actions">
                    <DeadlineAction policy={policy} lookupReady={idsState === "ready" && libraryState !== "loading"}
                      schedules={schedules} confirmedSchedules={confirmedSchedules} onAdd={onAddSchedule} />
                    {details.length > 0 && (
                      <button type="button" className={`sp-more my-btn-own${open ? " open" : ""}`} aria-expanded={open} onClick={() => setOpenId(open ? null : policy.id)}>
                        {open ? "접기" : "자세히 보기"} <FaChevronDown aria-hidden="true" />
                      </button>
                    )}
                    {url && (
                      <a className="sp-origin" href={url} target="_blank" rel="noopener noreferrer">
                        {policy.example ? "공식 기관 방문" : "공고 원문 보기"} <FaExternalLinkAlt aria-hidden="true" />
                      </a>
                    )}
                    {/* 목록 전체가 저장 당시 정보일 때는 위 안내로 충분하니, 최신 자료에서 빠진 정책에만 표시합니다. */}
                    {policy.origin === "snapshot" && libraryState === "ready" && <span className="sp-origin-note">최신 자료에 없어 저장 당시 정보로 보여요</span>}
                  </div>
                )}
                {open && (
                  <dl className="sp-details">
                    {details.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
                  </dl>
                )}
              </li>
            );
          })}
        </ul>
      ) : (
        <MyEmptyState
          icon={FaRegBookmark}
          title="이 상태의 관심 정책이 없어요"
          description="다른 신청 상태를 눌러 저장한 정책을 확인해 보세요."
          actionLabel="전체 보기"
          onAction={() => setFilter("all")}
        />
      )}

      <p className="sp-footnote"><FaInfoCircle aria-hidden="true" /> 이 목록은 정책 탐색을 돕기 위한 정보예요. 실제 지원 대상·금액·접수 일정은 기관의 최신 공고문을 기준으로 확인해 주세요.</p>
      {toast}
    </section>
  );
}
