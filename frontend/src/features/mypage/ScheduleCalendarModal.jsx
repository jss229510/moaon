// 마루 홈의 "일정 관리" 버튼으로 여는 캘린더 모달입니다.
// 날짜 칸을 누르거나 여러 날을 드래그하면 일정 입력 모달(기간·시간·상세 일정·태그 색상)이 하나 더 열리고,
// 사용자가 입력한 일정으로 오른쪽 "주요 일정"을 날짜순으로 정리합니다.
// 일정은 이사 계획(plan.schedules)에 저장되어 기존 journey 동기화로 서버에 함께 저장됩니다.
// 마이페이지 버튼 스타일이 섞이지 않도록 document.body에 포털로 띄웁니다.
import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { FaChevronLeft, FaChevronRight, FaPlus, FaTimes } from "react-icons/fa";
import "../../styles/schedule-calendar.css";

export const scheduleColors = [
  ["charcoal", "차콜", "#383633"],
  ["gold", "골드", "#C2A670"],
  ["sage", "세이지", "#7C9473"],
  ["blue", "블루", "#6B87A8"],
  ["rose", "로즈", "#C07A6E"],
  ["lavender", "라벤더", "#9184AE"],
];
const colorOf = (key) => (scheduleColors.find(([id]) => id === key) ?? scheduleColors[0])[2];
const weekdays = ["일", "월", "화", "수", "목", "금", "토"];
const pad = (n) => String(n).padStart(2, "0");
const toIso = (date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
const fromIso = (value) => {
  const [y, m, d] = value.split("-").map(Number);
  return new Date(y, m - 1, d);
};
const isIso = (value) => /^\d{4}-\d{2}-\d{2}$/.test(value ?? "");
const shiftDays = (value, days) => {
  const date = fromIso(value);
  date.setDate(date.getDate() + days);
  return toIso(date);
};
const daysBetween = (from, to) => Math.round((fromIso(to) - fromIso(from)) / 86400000);
const formatLong = (value) => {
  const date = fromIso(value);
  return `${date.getFullYear()}년 ${date.getMonth() + 1}월 ${date.getDate()}일 (${weekdays[date.getDay()]})`;
};
const formatShort = (value) => {
  const date = fromIso(value);
  return `${date.getMonth() + 1}월 ${date.getDate()}일 (${weekdays[date.getDay()]})`;
};
const dDay = (diff) => (diff === 0 ? "D-day" : diff > 0 ? `D-${diff}` : `D+${-diff}`);
export const formatScheduleTime = (item) =>
  item.time ? `${item.time}${item.endTime ? `–${item.endTime}` : ""}` : "종일";
// 같은 날은 종일 일정을 먼저, 그다음 시작 시간 순으로 정렬합니다.
export const sortSchedules = (list) =>
  [...list].sort((a, b) => a.date.localeCompare(b.date) || (a.time || "").localeCompare(b.time || ""));
// 여러 날에 걸친 일정은 endDate(마지막 날)를 가집니다. 없으면 하루 일정입니다.
export const scheduleEnd = (item) => (isIso(item.endDate) && item.endDate > item.date ? item.endDate : item.date);
const MAX_SPAN_DAYS = 62;
const spanDates = (start, end) => {
  const list = [];
  for (let day = start; day <= end && list.length < MAX_SPAN_DAYS; day = shiftDays(day, 1)) list.push(day);
  return list;
};
const formatRange = (start, end) => `${formatShort(start)} ~ ${formatShort(end)} · ${daysBetween(start, end) + 1}일`;
export const formatScheduleDate = (item) => (scheduleEnd(item) > item.date ? formatRange(item.date, scheduleEnd(item)) : formatLong(item.date));
export const newScheduleId = () => globalThis.crypto?.randomUUID?.() ?? `s-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

// 입주 예정일 일정: kind가 "move"인 일정은 하나만 두고, 그 시작 날짜를 이사 계획의 입주 예정일(plan.dates.move)로 씁니다.
export const MOVE_KIND = "move";
export const findMoveSchedule = (list) => (Array.isArray(list) ? list : []).find((item) => item.kind === MOVE_KIND) ?? null;
// 캘린더에서 일정 목록을 바꿀 때 씁니다. 입주 예정일 일정이 생기거나 옮겨지거나 지워지면 plan.dates.move도 함께 맞춥니다.
export function withSchedules(plan, update) {
  const prev = Array.isArray(plan?.schedules) ? plan.schedules : [];
  const next = update(prev);
  const before = findMoveSchedule(prev)?.date ?? null;
  const after = findMoveSchedule(next)?.date ?? null;
  if (before === after) return { ...plan, schedules: next };
  return { ...plan, schedules: next, dates: { ...(plan?.dates ?? {}), move: after ?? "" } };
}
// 날짜 입력칸에서 입주 예정일을 바꿀 때 씁니다. 캘린더의 입주 예정일 일정도 같은 날짜로 옮깁니다.
export function withMoveDate(plan, value) {
  const list = Array.isArray(plan?.schedules) ? plan.schedules : [];
  const current = findMoveSchedule(list);
  const rest = list.filter((item) => item.kind !== MOVE_KIND);
  const schedules = isIso(value)
    ? sortSchedules([...rest, { id: newScheduleId(), time: "", endTime: "", title: "입주 예정일", memo: "", color: "gold", ...current, kind: MOVE_KIND, date: value, endDate: "" }])
    : rest;
  return { ...plan, schedules, dates: { ...(plan?.dates ?? {}), move: value } };
}

// 달력 한 화면(일요일 시작, 앞뒤 달 날짜 포함)의 날짜 목록을 만듭니다.
function monthCells(year, month) {
  const start = new Date(year, month, 1);
  start.setDate(1 - start.getDay());
  const count = Math.ceil((new Date(year, month, 1).getDay() + new Date(year, month + 1, 0).getDate()) / 7) * 7;
  return Array.from({ length: count }, (_, index) => {
    const date = new Date(start);
    date.setDate(start.getDate() + index);
    return { iso: toIso(date), day: date.getDate(), weekday: date.getDay(), inMonth: date.getMonth() === month };
  });
}

// 모달 안에서 Tab 포커스가 밖으로 나가지 않게 합니다.
function trapTab(event, container) {
  if (event.key !== "Tab" || !container) return;
  const focusables = [...container.querySelectorAll("button:not(:disabled), input:not(:disabled), textarea:not(:disabled)")]
    .filter((node) => node.tabIndex >= 0 && node.offsetParent !== null);
  if (!focusables.length) return;
  const first = focusables[0];
  const last = focusables[focusables.length - 1];
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
}

// 열려 있는 동안 포커스를 가져오고, 닫히면 열었던 요소(또는 returnTo가 고른 요소)로 돌려줍니다.
// 여는 요소는 렌더 시점에 잡아야 자식 모달이 먼저 포커스를 옮겨도 섞이지 않습니다.
function useRestoreFocus(onOpen, returnTo) {
  const [opener] = useState(() => document.activeElement);
  useEffect(() => {
    onOpen?.();
    return () => {
      const target = returnTo ? returnTo(opener) : opener;
      if (target instanceof HTMLElement && target.isConnected) target.focus();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}

// 일정을 날짜별로 묶어 D-day와 함께 보여줍니다. 캘린더 모달의 "주요 일정"과 마루 홈의 "다가오는 일정"이 함께 씁니다.
export function ScheduleGroups({ items, onSelect, onSelectDate, className = "" }) {
  const today = toIso(new Date());
  const groups = items.reduce((acc, item) => {
    const last = acc[acc.length - 1];
    if (last?.date === item.date) last.items.push(item);
    else acc.push({ date: item.date, items: [item] });
    return acc;
  }, []);
  return (
    <ul className={`schedule-groups ${className}`.trim()}>
      {groups.map(({ date, items: dayItems }) => (
        <li key={date} className="schedule-group">
          <h4>
            {onSelectDate
              ? <button type="button" onClick={() => onSelectDate(date)}>{formatShort(date)}</button>
              : <span>{formatShort(date)}</span>}
            {/* 시작일이 지났어도 아직 끝나지 않은 기간 일정은 "진행 중"으로 표시합니다. */}
            <strong>{date < today && dayItems.some((item) => scheduleEnd(item) >= today) ? "진행 중" : dDay(daysBetween(today, date))}</strong>
          </h4>
          <ul>
            {dayItems.map((item) => (
              <li key={item.id}>
                <button type="button" className="schedule-entry" style={{ "--tag": colorOf(item.color) }} onClick={() => onSelect(item)}
                  aria-label={`${scheduleEnd(item) > date ? formatRange(date, scheduleEnd(item)) : formatShort(date)} ${formatScheduleTime(item)} ${item.title}${item.memo ? `, ${item.memo}` : ""}. 일정 수정`}>
                  <span className="schedule-entry-time">{formatScheduleTime(item)}</span>
                  <span className="schedule-entry-title">{item.kind === MOVE_KIND && <span className="schedule-move-badge">입주</span>}{item.title}</span>
                  {scheduleEnd(item) > date && <span className="schedule-entry-range">{formatRange(date, scheduleEnd(item))}</span>}
                  {item.memo && <span className="schedule-entry-memo">{item.memo}</span>}
                </button>
              </li>
            ))}
          </ul>
        </li>
      ))}
    </ul>
  );
}

const emptyDraft = (date, endDate = date) => ({ id: null, date, endDate, title: "", allDay: false, time: "09:00", endTime: "", memo: "", color: "charcoal", isMove: false });
// 입주 예정일로 새로 등록할 때의 기본값: 하루 종일, 골드 태그, 제목 "입주 예정일"
const moveDraft = (date) => ({ ...emptyDraft(date), title: "입주 예정일", allDay: true, color: "gold", isMove: true });

// endDate를 주면(달력에서 드래그로 여러 날을 고른 경우) 그 기간으로 새 일정을 시작합니다.
// initialMove를 주면(입주 예정일 카드의 "날짜 등록") 입주 예정일 체크가 켜진 채로 엽니다.
function ScheduleEditor({ date, endDate = null, schedules, initialId, initialMove = false, onSave, onDelete, onClose }) {
  const dayItems = sortSchedules(schedules.filter((item) => item.date <= date && scheduleEnd(item) >= date));
  const fromItem = (item) => ({ ...item, endDate: scheduleEnd(item), allDay: !item.time, time: item.time || "09:00", endTime: item.endTime || "", isMove: item.kind === MOVE_KIND });
  const [draft, setDraft] = useState(() => {
    const item = schedules.find((entry) => entry.id === initialId);
    return item ? fromItem(item) : initialMove ? moveDraft(date) : emptyDraft(date, endDate ?? date);
  });
  // 다른 날짜에 이미 입주 예정일이 있으면, 이번에 저장할 때 그 일정이 새 날짜로 바뀐다고 알려 줍니다.
  const existingMove = findMoveSchedule(schedules);
  const replacingMove = draft.isMove && existingMove && existingMove.id !== draft.id ? existingMove : null;
  const [error, setError] = useState("");
  const dialogRef = useRef(null);
  const titleRef = useRef(null);
  // 마루 홈 목록에서 바로 열렸다면 닫을 때 캘린더의 날짜 칸으로 포커스를 돌립니다.
  useRestoreFocus(() => titleRef.current?.focus(), (opener) =>
    opener?.closest?.(".schedule-modal, .schedule-calendar") ? opener : document.querySelector('.schedule-grid [tabindex="0"]'));

  const set = (changes) => {
    setError("");
    setDraft((current) => ({ ...current, ...changes }));
  };
  const edit = (item) => {
    setError("");
    setDraft(fromItem(item));
    titleRef.current?.focus();
  };
  const submit = (event) => {
    event.preventDefault();
    const title = draft.title.trim();
    if (!title) {
      setError("일정 제목을 입력해 주세요.");
      titleRef.current?.focus();
      return;
    }
    if (!isIso(draft.date)) {
      setError("날짜를 선택해 주세요.");
      return;
    }
    if (!isIso(draft.endDate) || draft.endDate < draft.date) {
      setError("종료 날짜는 시작 날짜와 같거나 늦어야 해요.");
      return;
    }
    if (daysBetween(draft.date, draft.endDate) >= MAX_SPAN_DAYS) {
      setError(`일정은 최대 ${MAX_SPAN_DAYS}일까지 이어서 등록할 수 있어요.`);
      return;
    }
    if (!draft.allDay && draft.endTime && draft.endTime <= draft.time) {
      setError("종료 시간은 시작 시간보다 늦어야 해요.");
      return;
    }
    onSave({
      id: draft.id ?? newScheduleId(),
      date: draft.date,
      endDate: draft.endDate > draft.date ? draft.endDate : "",
      time: draft.allDay ? "" : draft.time,
      endTime: draft.allDay ? "" : draft.endTime,
      title,
      memo: draft.memo.trim(),
      color: draft.color,
      ...(draft.isMove ? { kind: MOVE_KIND } : {}),
    });
    onClose();
  };

  return createPortal(
    <div className="schedule-modal-backdrop schedule-editor-backdrop" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <form
        ref={dialogRef}
        className="schedule-modal schedule-editor"
        role="dialog"
        aria-modal="true"
        aria-labelledby="schedule-editor-title"
        onSubmit={submit}
        onKeyDown={(event) => {
          // 위의 캘린더 모달까지 Esc·Tab이 전달되지 않게 여기서 멈춥니다.
          event.stopPropagation();
          if (event.key === "Escape") onClose();
          trapTab(event, dialogRef.current);
        }}
      >
        <header className="schedule-modal-head">
          <div>
            <h2 id="schedule-editor-title">{draft.id ? "일정 수정" : "새 일정"}</h2>
            <p>{isIso(draft.date) && isIso(draft.endDate) && draft.endDate > draft.date
              ? formatRange(draft.date, draft.endDate)
              : formatLong(isIso(draft.date) ? draft.date : date)}</p>
          </div>
          <button type="button" className="schedule-icon-button" onClick={onClose} aria-label="일정 입력 닫기"><FaTimes aria-hidden="true" /></button>
        </header>

        <div className="schedule-editor-body">
          {dayItems.length > 0 && (
            <section className="schedule-day-list" aria-label="이 날의 일정">
              <h3>이 날의 일정 {dayItems.length}개</h3>
              <ul>
                {dayItems.map((item) => (
                  <li key={item.id}>
                    <button type="button" className={`schedule-entry${draft.id === item.id ? " editing" : ""}`} style={{ "--tag": colorOf(item.color) }}
                      aria-current={draft.id === item.id ? "true" : undefined} onClick={() => edit(item)}>
                      <span className="schedule-entry-time">{formatScheduleTime(item)}</span>
                      <span className="schedule-entry-title">{item.kind === MOVE_KIND && <span className="schedule-move-badge">입주</span>}{item.title}</span>
                      {scheduleEnd(item) > item.date && <span className="schedule-entry-range">{formatRange(item.date, scheduleEnd(item))}</span>}
                    </button>
                  </li>
                ))}
              </ul>
              {draft.id && <button type="button" className="schedule-new" onClick={() => { setError(""); setDraft(emptyDraft(date, endDate ?? date)); titleRef.current?.focus(); }}>
                <FaPlus aria-hidden="true" /> 새 일정 추가
              </button>}
            </section>
          )}

          <label className="schedule-field">
            <span>일정 제목</span>
            <input ref={titleRef} type="text" value={draft.title} maxLength={40} placeholder="예: 이삿짐 견적 상담"
              onChange={(event) => set({ title: event.target.value })} aria-invalid={error === "일정 제목을 입력해 주세요."} />
          </label>

          {/* 입주 예정일로 등록하면 이사 일정·현황 화면의 '입주 예정일'에 이 일정의 시작 날짜가 표시됩니다. */}
          <label className={`schedule-move-toggle${draft.isMove ? " on" : ""}`}>
            <input type="checkbox" checked={draft.isMove} onChange={(event) => {
              const isMove = event.target.checked;
              set({ isMove, ...(isMove && !draft.title.trim() ? { title: "입주 예정일", allDay: true, color: "gold" } : {}) });
            }} />
            <span className="schedule-move-toggle-text">
              <strong>입주 예정일로 등록</strong>
              <small>{replacingMove
                ? `이미 등록한 입주 예정일(${formatShort(replacingMove.date)})은 이 날짜로 바뀌어요.`
                : "이사 일정·현황 화면의 입주 예정일에 시작 날짜가 표시돼요."}</small>
            </span>
          </label>

          <div className="schedule-field-row">
            <label className="schedule-field">
              <span>시작 날짜</span>
              <input type="date" value={draft.date} onChange={(event) => {
                const value = event.target.value;
                // 시작 날짜를 종료 날짜보다 뒤로 옮기면 종료 날짜도 함께 따라갑니다.
                set({ date: value, ...(isIso(value) && (!isIso(draft.endDate) || draft.endDate < value) ? { endDate: value } : {}) });
              }} />
            </label>
            <label className="schedule-field">
              <span>종료 날짜</span>
              <input type="date" value={draft.endDate} min={isIso(draft.date) ? draft.date : undefined} onChange={(event) => set({ endDate: event.target.value })} />
            </label>
          </div>
          <label className="schedule-allday">
            <input type="checkbox" checked={draft.allDay} onChange={(event) => set({ allDay: event.target.checked })} />
            <span>하루 종일</span>
          </label>

          {!draft.allDay && (
            <div className="schedule-field-row">
              <label className="schedule-field">
                <span>시작 시간</span>
                <input type="time" value={draft.time} onChange={(event) => set({ time: event.target.value || "09:00" })} />
              </label>
              <label className="schedule-field">
                <span>종료 시간 <em>(선택)</em></span>
                <input type="time" value={draft.endTime} onChange={(event) => set({ endTime: event.target.value })} />
              </label>
            </div>
          )}

          <label className="schedule-field">
            <span>상세 일정</span>
            <textarea value={draft.memo} maxLength={300} rows={4} placeholder="장소, 준비물, 연락처 등을 적어 두세요."
              onChange={(event) => set({ memo: event.target.value })} />
          </label>

          <fieldset className="schedule-colors">
            <legend>태그 색상</legend>
            <div>
              {scheduleColors.map(([key, label, hex]) => (
                <label key={key} className="schedule-swatch" style={{ "--tag": hex }}>
                  <input type="radio" name="schedule-color" value={key} checked={draft.color === key} onChange={() => set({ color: key })} />
                  <span aria-hidden="true" />
                  <em>{label}</em>
                </label>
              ))}
            </div>
          </fieldset>

          {error && <p className="schedule-error" role="alert">{error}</p>}
        </div>

        <footer className="schedule-modal-foot">
          {draft.id && <button type="button" className="schedule-delete" onClick={() => { onDelete(draft.id); onClose(); }}>삭제</button>}
          <button type="button" className="schedule-cancel" onClick={onClose}>취소</button>
          <button type="submit" className="schedule-done">저장</button>
        </footer>
      </form>
    </div>,
    document.body,
  );
}

// 달력(월 이동·날짜 칸·드래그 선택)과 일정 입력 모달입니다. 일정 관리 모달과 "이사 일정·현황" 화면이 함께 쓰며,
// 둘 다 같은 plan.schedules를 읽고 고치므로 한쪽에서 바꾸면 다른 쪽에도 그대로 보입니다.
// apiRef로 openEditor·focusDate를 바깥(주요 일정 목록)에 열어 주고, onEditorChange로 입력 모달이 열렸는지 알립니다.
export function ScheduleCalendar({ schedules = [], onChange, initialEditor = null, autoFocus = false, apiRef = null, onEditorChange, className = "" }) {
  const today = toIso(new Date());
  const [focused, setFocused] = useState(initialEditor?.date ?? today);
  const [cursor, setCursor] = useState(() => {
    const date = initialEditor?.date ? fromIso(initialEditor.date) : new Date();
    return { year: date.getFullYear(), month: date.getMonth() };
  });
  const [editor, setEditor] = useState(initialEditor);
  // 마우스로 날짜 칸을 끌면 시작(anchor)부터 현재 칸(current)까지 여러 날을 함께 선택합니다.
  const [drag, setDrag] = useState(null);
  const dragRef = useRef(null);
  const suppressClickRef = useRef(false);
  const gridRef = useRef(null);
  const focusCellRef = useRef(false);

  // 일정 관리 모달에서는 열리자마자 날짜 칸에 포커스를 둡니다(화면 안에 놓인 달력은 포커스를 빼앗지 않습니다).
  useEffect(() => {
    if (autoFocus && !initialEditor) gridRef.current?.querySelector('[tabindex="0"]')?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    onEditorChange?.(Boolean(editor));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [Boolean(editor)]);

  // 방향키로 날짜를 옮긴 뒤에는 그 칸으로 포커스를 따라가게 합니다.
  useEffect(() => {
    if (!focusCellRef.current) return;
    focusCellRef.current = false;
    gridRef.current?.querySelector(`[data-date="${focused}"]`)?.focus();
  }, [focused, cursor]);

  const focusDate = (value, moveFocus = false) => {
    const date = fromIso(value);
    focusCellRef.current = moveFocus;
    setFocused(value);
    setCursor({ year: date.getFullYear(), month: date.getMonth() });
  };
  const moveMonth = (delta) => {
    const date = new Date(cursor.year, cursor.month + delta, 1);
    setCursor({ year: date.getFullYear(), month: date.getMonth() });
  };
  const openEditor = (date, id = null, endDate = null) => {
    setFocused(date);
    setEditor({ date, id, endDate });
  };

  const startDrag = (event, iso) => {
    // 터치는 화면 스크롤과 겹치므로 드래그 선택은 마우스·펜에서만 씁니다(터치는 입력 창의 종료 날짜로 기간을 정합니다).
    if (event.pointerType === "touch" || event.button !== 0) return;
    dragRef.current = { anchor: iso, current: iso };
    setDrag(dragRef.current);
  };
  const moveDrag = (event) => {
    if (!dragRef.current) return;
    const cell = document.elementFromPoint(event.clientX, event.clientY)?.closest?.("[data-date]");
    if (!cell || !gridRef.current?.contains(cell) || cell.dataset.date === dragRef.current.current) return;
    dragRef.current = { ...dragRef.current, current: cell.dataset.date };
    setDrag(dragRef.current);
  };
  useEffect(() => {
    if (!drag) return undefined;
    const finish = () => {
      const selection = dragRef.current;
      dragRef.current = null;
      setDrag(null);
      if (!selection || selection.anchor === selection.current) return; // 한 칸만 눌렀다면 평소 클릭으로 처리합니다.
      const [start, end] = [selection.anchor, selection.current].sort();
      suppressClickRef.current = true;
      setTimeout(() => { suppressClickRef.current = false; }, 0);
      openEditor(start, null, end);
    };
    const cancel = () => {
      dragRef.current = null;
      setDrag(null);
    };
    window.addEventListener("pointerup", finish);
    window.addEventListener("pointercancel", cancel);
    return () => {
      window.removeEventListener("pointerup", finish);
      window.removeEventListener("pointercancel", cancel);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drag !== null]);
  const dragRange = drag ? [drag.anchor, drag.current].sort() : null;
  const dragDays = dragRange ? daysBetween(dragRange[0], dragRange[1]) + 1 : 0;
  const save = (item) => {
    // 입주 예정일은 하나만 둡니다. 새로 입주 예정일을 저장하면 예전 입주 예정일 일정은 지웁니다.
    onChange((list) => sortSchedules([...list.filter((entry) => entry.id !== item.id && !(item.kind === MOVE_KIND && entry.kind === MOVE_KIND)), item]));
    focusDate(item.date);
  };
  const remove = (id) => onChange((list) => list.filter((entry) => entry.id !== id));

  const byDate = {};
  sortSchedules(schedules).forEach((item) => spanDates(item.date, scheduleEnd(item)).forEach((day) => (byDate[day] ??= []).push(item)));
  const cells = monthCells(cursor.year, cursor.month);
  // 주(7칸)마다 일정을 줄(lane)에 배치합니다. 여러 날 일정은 그 주 안에서 같은 줄을 지켜야 막대가 이어져 보입니다.
  const lanesByDate = {};
  for (let index = 0; index < cells.length; index += 7) {
    const week = cells.slice(index, index + 7);
    const first = week[0].iso;
    const last = week[6].iso;
    const occupied = [];
    schedules
      .filter((item) => item.date <= last && scheduleEnd(item) >= first)
      .sort((a, b) => a.date.localeCompare(b.date)
        || daysBetween(b.date, scheduleEnd(b)) - daysBetween(a.date, scheduleEnd(a))
        || (a.time || "").localeCompare(b.time || ""))
      .forEach((item) => {
        const days = week.filter((cell) => cell.iso >= item.date && cell.iso <= scheduleEnd(item)).map((cell) => cell.iso);
        let lane = 0;
        while (occupied[lane] && days.some((day) => occupied[lane].has(day))) lane += 1;
        occupied[lane] ??= new Set();
        days.forEach((day) => {
          occupied[lane].add(day);
          (lanesByDate[day] ??= [])[lane] = item;
        });
      });
  }
  const VISIBLE_LANES = 2;

  const onGridKeyDown = (event) => {
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[event.key];
    if (step) {
      event.preventDefault();
      focusDate(shiftDays(focused, step), true);
    } else if (event.key === "PageUp" || event.key === "PageDown") {
      event.preventDefault();
      const date = fromIso(focused);
      date.setMonth(date.getMonth() + (event.key === "PageUp" ? -1 : 1));
      focusDate(toIso(date), true);
    }
  };
  // 보이는 달에 포커스 날짜가 없으면 그 달 1일(이번 달이면 오늘)을 Tab 대상으로 둡니다.
  const tabDate = cells.some((cell) => cell.iso === focused && cell.inMonth)
    ? focused
    : cells.find((cell) => cell.iso === today && cell.inMonth)?.iso ?? toIso(new Date(cursor.year, cursor.month, 1));

  if (apiRef) apiRef.current = { openEditor, focusDate };

  return (
    <div className={`schedule-calendar ${className}`.trim()}>
      <div className="schedule-calendar-bar">
        <button type="button" className="schedule-icon-button" onClick={() => moveMonth(-1)} aria-label="이전 달"><FaChevronLeft aria-hidden="true" /></button>
        <h3 aria-live="polite">{cursor.year}년 {cursor.month + 1}월</h3>
        <button type="button" className="schedule-icon-button" onClick={() => moveMonth(1)} aria-label="다음 달"><FaChevronRight aria-hidden="true" /></button>
      </div>
      <div className="schedule-weekdays" aria-hidden="true">
        {weekdays.map((day, index) => <span key={day} className={index === 0 ? "sun" : index === 6 ? "sat" : ""}>{day}</span>)}
      </div>
      <div ref={gridRef} className="schedule-grid" role="group" aria-label={`${cursor.year}년 ${cursor.month + 1}월 달력. 날짜를 누르면 일정을 입력할 수 있어요.`} onKeyDown={onGridKeyDown}
        onPointerMove={moveDrag}>
        {cells.map((cell) => {
          const items = byDate[cell.iso] ?? [];
          const classes = [
            "schedule-day",
            cell.inMonth ? "" : "outside",
            cell.iso === today ? "today" : "",
            cell.iso === focused ? "focused" : "",
            dragRange && cell.iso >= dragRange[0] && cell.iso <= dragRange[1] ? "in-range" : "",
            dragDays > 1 && cell.iso === dragRange[0] ? "range-start" : "",
            dragDays > 1 && cell.iso === dragRange[1] ? "range-end" : "",
            cell.weekday === 0 ? "sun" : cell.weekday === 6 ? "sat" : "",
          ].filter(Boolean).join(" ");
          return (
            <button
              key={cell.iso}
              type="button"
              data-date={cell.iso}
              className={classes}
              tabIndex={cell.iso === tabDate ? 0 : -1}
              aria-current={cell.iso === today ? "date" : undefined}
              aria-label={`${formatLong(cell.iso)}${items.length ? `, 일정 ${items.length}개: ${items.map((item) => item.title).join(", ")}` : ""}. 일정 입력`}
              onFocus={() => setFocused(cell.iso)}
              onPointerDown={(event) => startDrag(event, cell.iso)}
              onClick={() => !suppressClickRef.current && openEditor(cell.iso)}
            >
              <span className="schedule-day-num">{cell.day}</span>
              {items.length > 0 && (() => {
                const lanes = lanesByDate[cell.iso] ?? [];
                const hidden = lanes.slice(VISIBLE_LANES).filter(Boolean).length;
                return <span className="schedule-day-events" aria-hidden="true">
                  {lanes.slice(0, VISIBLE_LANES).map((item, lane) => {
                    if (!item) return <span key={`empty-${lane}`} className="schedule-chip-spacer" />;
                    const end = scheduleEnd(item);
                    // 기간 일정은 첫날(또는 주의 첫 칸)에서 시작하고 마지막 날(또는 주의 끝 칸)에서 끝나는 막대 조각으로 그립니다.
                    const segStart = item.date === cell.iso || cell.weekday === 0;
                    const segEnd = end === cell.iso || cell.weekday === 6;
                    const multi = end > item.date;
                    const classes = ["schedule-chip", multi ? "multi" : "", multi && !segStart ? "joined-left" : "", multi && !segEnd ? "joined-right" : ""]
                      .filter(Boolean).join(" ");
                    // 제목은 막대 조각의 첫 칸에만 쓰고, 그 조각이 이어지는 날 수(--span)만큼 넓혀 이어진 막대 위에 펼칩니다.
                    const weekEnd = shiftDays(cell.iso, 6 - cell.weekday);
                    const span = daysBetween(cell.iso, end < weekEnd ? end : weekEnd) + 1;
                    const label = item.kind === MOVE_KIND ? `🏠 ${item.title}` : item.title;
                    return <span key={item.id} className={classes} style={{ "--tag": colorOf(item.color) }}>
                      {segStart
                        ? (multi && span > 1 ? <span className="schedule-chip-title" style={{ "--span": span }}>{label}</span> : label)
                        : "\u00a0"}
                    </span>;
                  })}
                  {hidden > 0 && <span className="schedule-more">+{hidden}</span>}
                </span>;
              })()}
            </button>
          );
        })}
      </div>
      <p className={`schedule-drag-hint${dragDays > 1 ? " active" : ""}`} aria-live="polite">
        {dragDays > 1 ? `${formatRange(dragRange[0], dragRange[1])} 선택 중` : "여러 날을 드래그하면 기간 일정을 한 번에 입력할 수 있어요."}
      </p>
      {editor && <ScheduleEditor date={editor.date} endDate={editor.endDate} schedules={schedules} initialId={editor.id} initialMove={Boolean(editor.move)}
        onSave={save} onDelete={remove} onClose={() => setEditor(null)} />}
    </div>
  );
}

// 마루 홈의 "캘린더" 버튼으로 여는 일정 관리 모달입니다. 왼쪽은 달력, 오른쪽은 주요 일정 목록입니다.
// initialEditor({ date, id })를 주면 열리자마자 그 일정의 입력 모달을 함께 띄웁니다(마루 홈 목록에서 바로 수정할 때).
export default function ScheduleCalendarModal({ schedules = [], onChange, onClose, initialEditor = null }) {
  const today = toIso(new Date());
  const [showPast, setShowPast] = useState(false);
  const [editorOpen, setEditorOpen] = useState(Boolean(initialEditor));
  const dialogRef = useRef(null);
  const calendarRef = useRef(null);

  // 닫히면 원래 버튼으로 포커스를 돌려주고, 열려 있는 동안 배경 스크롤을 막습니다.
  useRestoreFocus();
  useEffect(() => {
    const { overflow } = document.body.style;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = overflow;
    };
  }, []);

  // 끝나지 않은 기간 일정은 다가오는 일정에 남겨 둡니다.
  const upcoming = sortSchedules(schedules.filter((item) => scheduleEnd(item) >= today));
  const past = sortSchedules(schedules.filter((item) => scheduleEnd(item) < today)).reverse();
  const openEditor = (item) => calendarRef.current?.openEditor(item.date, item.id);
  const focusDate = (date) => calendarRef.current?.focusDate(date);

  return createPortal(
    <div className="schedule-modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && !editorOpen && onClose()}>
      <section
        ref={dialogRef}
        className="schedule-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="schedule-modal-title"
        aria-hidden={editorOpen ? "true" : undefined}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.stopPropagation();
            onClose();
            return;
          }
          trapTab(event, dialogRef.current);
        }}
      >
        <header className="schedule-modal-head">
          <div>
            <h2 id="schedule-modal-title">일정 관리</h2>
            <p>날짜를 누르거나 여러 날을 드래그해 일정을 추가하면 주요 일정에 날짜순으로 정리돼요.</p>
          </div>
          <button type="button" className="schedule-icon-button" onClick={onClose} aria-label="일정 관리 닫기"><FaTimes aria-hidden="true" /></button>
        </header>

        <div className="schedule-modal-body">
          <ScheduleCalendar schedules={schedules} onChange={onChange} initialEditor={initialEditor} autoFocus
            apiRef={calendarRef} onEditorChange={setEditorOpen} />

          <aside className="schedule-side" aria-labelledby="schedule-summary-title">
            <header className="schedule-side-head">
              <h3 id="schedule-summary-title">주요 일정</h3>
            </header>
            {upcoming.length
              ? <ScheduleGroups items={upcoming} onSelect={openEditor} onSelectDate={focusDate} />
              : <p className="schedule-empty">다가오는 일정이 없어요.<br />달력에서 날짜를 눌러 일정을 추가해 보세요.</p>}
            {past.length > 0 && <>
              <button type="button" className="schedule-past-toggle" aria-expanded={showPast} onClick={() => setShowPast((value) => !value)}>
                지난 일정 {past.length}개 {showPast ? "접기" : "보기"}
              </button>
              {showPast && <ScheduleGroups className="past" items={past} onSelect={openEditor} onSelectDate={focusDate} />}
            </>}
          </aside>
        </div>

        <footer className="schedule-modal-foot">
          <button type="button" className="schedule-done" onClick={onClose}>완료</button>
        </footer>
      </section>
    </div>,
    document.body,
  );
}
