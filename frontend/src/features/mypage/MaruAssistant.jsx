// 마이페이지 "개인비서 마루"의 마루 홈 화면입니다.
import React, { useState } from "react";
import {
  FaArrowRight,
  FaBookmark,
  FaCalendarAlt,
  FaCalendarCheck,
  FaCheck,
  FaCheckCircle,
  FaChevronRight,
  FaClipboardList,
  FaFileAlt,
  FaHeart,
} from "react-icons/fa";
import maruImage from "../../assets/maru-beaver.png";
import { menuLabel } from "./MySidebar";
import { getMoveTasks } from "./moveTasks";
import MaruAskChat from "./MaruAskChat";
import ScheduleCalendarModal, { ScheduleGroups, scheduleEnd, sortSchedules, withSchedules } from "./ScheduleCalendarModal";

export default function MaruAssistant({ plan, userName, onOpenTab, onOpenJourney, onNavigate, onOpenPolicy, onUpdatePlan, compact = false }) {
  // null이면 닫힘, { initialEditor }가 있으면 그 일정의 입력 모달까지 함께 엽니다.
  const [calendar, setCalendar] = useState(null);
  const area = plan?.area;
  const region = area ? `${area.city} ${area.name}` : "";
  const group = plan?.regions?.[region];
  const home = group?.homes?.find(item => item.id === group.selectedId);
  const today = new Date().toLocaleDateString("sv-SE");
  // 이사 체크리스트와 같은 데이터(plan.regions[지역].progress[집])를 입주 예정일 기준으로 나눠 씁니다.
  const { moveDate, movedIn, section: currentSection, title: taskTitle, dateLabel, tasks: prepTasks, pending, missedCount } =
    getMoveTasks(plan, home, group?.progress?.[home?.id]);
  const doneCount = prepTasks.length - pending.length;
  // 동그라미를 누르면 마루 홈에서 바로 완료로 표시합니다.
  const completeTask = task => onUpdatePlan?.(current => {
    const saved = current.regions?.[region];
    if (!saved || !home) return current;
    const list = saved.progress?.[home.id] ?? [];
    if (list.includes(task)) return current;
    return { ...current, regions: { ...current.regions, [region]: { ...saved, progress: { ...(saved.progress ?? {}), [home.id]: [...list, task] } } } };
  });
  // 다가오는 일정은 사용자가 일정 관리 캘린더에서 직접 입력한 일정(plan.schedules)으로 보여줍니다.
  const schedules = Array.isArray(plan?.schedules) ? plan.schedules : [];
  // 여러 날 일정은 마지막 날이 지나기 전까지 다가오는 일정에 남깁니다.
  const upcoming = sortSchedules(schedules.filter(item => scheduleEnd(item) >= today));
  return <section className="maru-management" aria-label="개인비서 마루">
    <header className="maru-greeting">
      <img src={maruImage} alt="개인비서 마루" />
      <h2>{userName || "회원"}님, 마루와 주거 관리를 이어가요.</h2>
      {region && <p>{home ? `${region} · ${home.title}` : region}</p>}
    </header>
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
            ["favorites", FaHeart],
            ["policies", FaBookmark],
            ["documents", FaFileAlt],
          ].map(([tab, Icon]) => (
            <button key={tab} type="button" className="maru-shortcut" onClick={() => onOpenTab(tab)}>
              <span className="maru-shortcut-icon" aria-hidden="true"><Icon /></span>
              <span className="maru-shortcut-label">{menuLabel(tab)}</span>
              <FaChevronRight className="maru-shortcut-arrow" aria-hidden="true" />
            </button>
          ))}
        </nav>
        <section className="maru-pending">
          <div className="maru-pending-head">
            <h3>{taskTitle || "오늘 확인할 준비 항목"}</h3>
            {home && <span className={`maru-pending-count${pending.length ? "" : " done"}`}>{pending.length ? `미완료 ${pending.length}개` : "모두 완료"}</span>}
          </div>
          {home ? <>
            <div className="maru-pending-progress" role="progressbar" aria-label="준비 항목 진행률" aria-valuemin={0} aria-valuemax={prepTasks.length} aria-valuenow={doneCount}>
              <i style={{ width: `${prepTasks.length ? (doneCount / prepTasks.length) * 100 : 0}%` }} />
            </div>
            <p className="maru-pending-meta">{dateLabel && `${dateLabel} · `}{doneCount}/{prepTasks.length} 완료 · {home.title}</p>
            {pending.length ? <ul className="maru-pending-list">
              {pending.slice(0, 3).map(item => <li key={item.task}>
                <button type="button" className="maru-pending-check my-btn-own" aria-label={`${item.task} 완료로 표시`} onClick={() => completeTask(item.task)}><FaCheck aria-hidden="true" /></button>
                <button type="button" className="maru-pending-item my-btn-own" onClick={() => onOpenTab(item.section)}>
                  <span className="maru-pending-tag">{item.label}</span>
                  <span className="maru-pending-text">{item.task}</span>
                  <FaChevronRight aria-hidden="true" />
                </button>
              </li>)}
            </ul> : <div className="maru-pending-empty done"><span aria-hidden="true"><FaCheckCircle /></span><p>{moveDate && !movedIn ? "입주 전 할 일을 모두 확인했어요. 입주 당일부터 입주 후 할 일을 보여 드려요." : "저장된 준비 항목을 모두 확인했어요."}</p></div>}
            {missedCount > 0 && <button type="button" className="maru-pending-more my-btn-own" onClick={() => onOpenTab("moving")}>
              입주 전 할 일이 {missedCount}개 남아 있어요
              <FaChevronRight aria-hidden="true" />
            </button>}
            {!moveDate && <button type="button" className="maru-pending-more my-btn-own" aria-haspopup="dialog" onClick={() => setCalendar({ initialEditor: { date: today, id: null, move: true } })}>
              입주 예정일을 등록하면 입주 전·후로 나눠 보여 드려요
              <FaChevronRight aria-hidden="true" />
            </button>}
            <button type="button" className="maru-pending-more my-btn-own" onClick={() => onOpenTab(pending[0]?.section ?? currentSection)}>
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
    {/* 마루가 뽑은 일정은 여기서만 저장합니다. 같은 일정을 두 번 눌러도 한 번만 들어갑니다. */}
    {!compact && <MaruAskChat schedules={schedules} onOpenTab={onOpenTab} onNavigate={onNavigate} onOpenPolicy={onOpenPolicy}
      onEditSchedule={entry => setCalendar({ initialEditor: { date: schedules.find(item => item.id === entry.id)?.date ?? entry.date, id: entry.id } })}
      onAddSchedule={entry => onUpdatePlan?.(current => current.schedules?.some(item => item.id === entry.id) ? current
        : withSchedules(current, list => sortSchedules([...list, entry])))} />}
    {compact && <button type="button" onClick={() => onOpenTab("maru")}>개인비서 마루 열기</button>}
    {calendar && <ScheduleCalendarModal schedules={schedules} initialEditor={calendar.initialEditor} onClose={() => setCalendar(null)}
      onChange={update => onUpdatePlan?.(current => withSchedules(current, update))} />}
  </section>;
}
