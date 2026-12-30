// 마이페이지 "이사 일정·현황" 화면 아래쪽의 이사 체크리스트입니다.
import React, { useEffect, useRef, useState } from "react";
import { FaChevronRight, FaExternalLinkAlt, FaFileAlt, FaLandmark, FaPen, FaPlus, FaTrashAlt } from "react-icons/fa";
import { links } from "../../links";
import { loadUserState, saveUserState } from "../../utils/userStateSync";
import { getServerSession } from "../../utils/apiClient";

const checklistSeed = [
  {
    id: "registry",
    stage: "계약 전",
    title: "등기부등본 확인하기",
    description: "소유자, 근저당권, 선순위 권리를 확인해요.",
    link: "계약서 분석 내역",
    region: false,
  },
  {
    id: "draft",
    stage: "계약 전",
    title: "계약서 초안 검토 요청하기",
    description: "특약과 보증금 반환 조건을 미리 점검해요.",
    link: "계약서 분석 내역",
    region: false,
  },
  {
    id: "date",
    stage: "계약 시",
    title: "확정일자 받기",
    description: "계약 후 주민센터 또는 온라인에서 신청해요.",
    link: "주거지원 정책",
    region: false,
  },
  {
    id: "movein",
    stage: "입주 전후",
    title: "전입신고",
    description: "새 주소지 관할 주민센터 또는 온라인으로 처리해요.",
    link: "주거지원 정책",
    region: true,
  },
  {
    id: "support",
    stage: "입주 전후",
    title: "주거지원 신청 서류 준비",
    description: "지역별 공고와 필요 서류를 함께 확인해요.",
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

// journey를 주면 고른 집의 이사 준비·입주 후 할 일을 같은 목록에 함께 보여 줍니다.
// 그 할 일은 집마다 이사 계획(plan)에 저장되므로 체크도 journey.onToggle로 이사 계획에 기록합니다.
export default function MoveChecklist({ onOpenTab, journey = null, openStage }) {
  const [stage, setStage] = useState(openStage ?? "계약 전");
  const sectionRef = useRef(null);
  // 다른 화면의 바로가기로 들어오면 해당 탭을 열고 체크리스트가 보이는 위치로 이동합니다.
  useEffect(() => {
    if (!openStage) return;
    setStage(openStage);
    sectionRef.current?.scrollIntoView({ block: "start" });
  }, [openStage]);
  // 같은 화면의 "입주 후 할 일 보기" 버튼으로 요청한 탭도 똑같이 엽니다. 누를 때마다 새 객체라 같은 탭을 다시 눌러도 이동합니다.
  const stageRequest = journey?.stageRequest;
  useEffect(() => {
    if (!stageRequest) return;
    setStage(stageRequest.stage);
    setShowCompleted(true);
    const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    sectionRef.current?.scrollIntoView({ block: "start", behavior: calm ? "auto" : "smooth" });
  }, [stageRequest]);
  const [items, setItems] = useState(loadCachedChecklist);
  const latestItems = useRef(items);
  const [saveStatus, setSaveStatus] = useState("idle");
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
          latestItems.current = value;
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
  const saveItems = (next) => {
    const owner = getServerSession()?.userId;
    setSaveStatus("saving");
    lastChecklistSave = lastChecklistSave.then(async () => {
      if (!owner || getServerSession()?.userId !== owner) return;
      try {
        await saveUserState("moveChecklist", next);
        if (getServerSession()?.userId !== owner) return;
        cacheChecklist(next);
        if (latestItems.current === next) setSaveStatus("saved");
      } catch {
        if (latestItems.current === next) setSaveStatus("error");
      }
    });
  };
  const updateItems = (update) => {
    if (locked) return;
    const next = update(latestItems.current);
    latestItems.current = next;
    setItems(next);
    saveItems(next);
  };
  const [memoTarget, setMemoTarget] = useState(null);
  // 모두 완료하면 목록을 접어 두고, "완료한 항목 다시 보기"나 단계 탭을 누르면 다시 펼칩니다.
  const [showCompleted, setShowCompleted] = useState(false);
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
  const allDone = totalCount > 0 && completeCount === totalCount;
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
    <section className="move-checklist" ref={sectionRef}>
      <main className="move-checklist-main">
        <header className="checklist-head">
          <h2>이사 체크리스트</h2>
          <button type="button" className="checklist-add" onClick={addItem} disabled={locked}>
            <FaPlus aria-hidden="true" />
            항목 추가
          </button>
        </header>
        {saveStatus === "saving" && <p role="status">체크리스트를 저장하고 있어요.</p>}
        {saveStatus === "saved" && <p role="status">체크리스트를 저장했어요.</p>}
        {saveStatus === "error" && (
          <p className="checklist-load-error" role="alert">
            최근 변경사항을 저장하지 못했어요. 이 화면을 나가기 전에 다시 저장해 주세요.
            <button type="button" onClick={() => saveItems(latestItems.current)}>다시 저장</button>
          </p>
        )}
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
              onClick={() => {
                setStage(key);
                setShowCompleted(true);
              }}
            >
              {label}
              <span className="checklist-tab-count">{stageCount(key)}</span>
            </button>
          ))}
        </div>
        {showGuide && journey.emptyGuide}
        {allDone && (
          <div className="checklist-complete">
            <span>모두 완료했어요</span>
            <button type="button" className="my-btn-own" aria-expanded={showCompleted} onClick={() => setShowCompleted((value) => !value)}>
              {showCompleted ? "목록 접기" : "완료한 항목 다시 보기"}
            </button>
          </div>
        )}
        {allDone && !showCompleted ? null : visible.length ? (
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
