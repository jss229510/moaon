import React from "react";
import { getMoveTasks } from "./moveTasks";
import { formatScheduleTime, scheduleEnd, sortSchedules } from "./ScheduleCalendarModal";
import "./DashboardOverview.css";

const money = value => Number.isFinite(value) && value >= 0 ? `${value.toLocaleString("ko-KR")}만 원` : "미입력";
const dotDate = value => value.replaceAll("-", ".");
const dayDiff = (from, to) => Math.round((Date.parse(to) - Date.parse(from)) / 86400000);

export default function DashboardOverview({ plan, userName, onOpenTab, onOpenJourney }) {
  const region = plan?.area ? `${plan.area.city} ${plan.area.name}` : "";
  const group = plan?.regions?.[region];
  const home = group?.homes?.find(item => item.id === group.selectedId);
  // 마루 홈과 같은 기준으로, 입주 전에는 이사 준비, 입주 당일부터는 입주 후 할 일을 보여 줍니다.
  const { moveDate, movedIn, title: taskTitle, dateLabel, pending, missedCount } = getMoveTasks(plan, home, group?.progress?.[home?.id]);
  const today = new Date().toLocaleDateString("sv-SE");
  // 가장 가까운 일정은 캘린더(마루 홈·이사 일정·현황)에 입력한 일정 중 아직 끝나지 않은 첫 일정입니다.
  const schedules = Array.isArray(plan?.schedules) ? plan.schedules : [];
  const nextItem = sortSchedules(schedules.filter(item => scheduleEnd(item) >= today))[0];
  const nextEnd = nextItem ? scheduleEnd(nextItem) : "";
  const nextDiff = nextItem ? dayDiff(today, nextItem.date) : 0;
  const nextBadge = !nextItem ? "" : nextDiff < 0 ? "진행 중" : nextDiff === 0 ? "D-day" : `D-${nextDiff}`;
  return <section className="dashboard-overview" aria-label="내 주거 관리 요약">
    <header className="dashboard-overview-heading"><h2>{userName || "회원"}님, 준비한 내용을 이어서 살펴보세요.</h2></header>
    <div className="dashboard-overview-grid">
      <section className="dashboard-home-summary"><div className="dashboard-overview-section-head"><h3>{home ? "선택한 주거지" : "탐색 중인 주거지"}</h3><span>{home ? "주거지 선택됨" : "주거지 선택 전"}</span></div><p className="dashboard-home-region">{region || "아직 정한 지역이 없어요"}</p><h3 className="dashboard-home-name">{home?.title || "나에게 맞는 집부터 찾아볼까요?"}</h3>{home ? <dl>{[["보증금",home.deposit],["월세",home.rent],["관리비",home.maintenance]].map(([label,value]) => <div key={label}><dt>{label}</dt><dd>{money(value)}</dd></div>)}</dl> : <p className="dashboard-home-description">마루와 정한 조건으로 동네와 매물을 비교하고, 정책·계약 준비를 이어갈 수 있어요.</p>}<div className="dashboard-home-actions"><button type="button" className="dashboard-overview-primary" onClick={() => onOpenJourney(home ? 6 : region ? 2 : 1)}>{home ? "주거지원 분석 이어가기" : "주거지 찾기"}</button><button type="button" onClick={() => home ? onOpenJourney(3) : onOpenTab("conditions")}>{home ? "계약 준비 확인" : "내 조건 확인"}</button></div></section>
      <section className="dashboard-preparation"><div className="dashboard-overview-section-head"><h3>{taskTitle || "다음으로 준비할 일"}</h3><span>{home ? `${dateLabel && `${dateLabel} · `}미완료 ${pending.length}개` : "주거지 선택 후 확인"}</span></div>{pending.length ? <ul>{pending.slice(0,3).map(({task,section}) => <li key={task}><button type="button" onClick={() => onOpenTab(section)}>{task}</button><span>확인 전</span></li>)}</ul> : <p className="dashboard-preparation-empty">{home ? (moveDate && !movedIn ? "입주 전 할 일을 모두 확인했어요. 입주 당일부터 입주 후 할 일을 보여 드려요." : "등록된 준비 항목을 모두 확인했어요.") : "주거지를 선택하면 이사와 입주 준비 항목을 확인할 수 있어요."}</p>}{missedCount > 0 && <button type="button" className="dashboard-preparation-note my-btn-own" onClick={() => onOpenTab("moving")}>입주 전 할 일이 {missedCount}개 남아 있어요 ›</button>}{home && !moveDate && <button type="button" className="dashboard-preparation-note my-btn-own" onClick={() => onOpenTab("journey-dashboard")}>입주 예정일을 등록하면 입주 전·후로 나눠 보여 드려요 ›</button>}<div className="dashboard-next-date"><div><span>가장 가까운 일정</span><strong>{nextItem ? nextItem.title : "아직 등록한 일정이 없어요"}</strong>{nextItem && <time dateTime={nextItem.date}>{dotDate(nextItem.date)}{nextEnd > nextItem.date ? ` ~ ${dotDate(nextEnd).slice(5)}` : ""} · {formatScheduleTime(nextItem)} · {nextBadge}</time>}</div><button type="button" onClick={() => onOpenTab("journey-dashboard")}>{nextItem ? "일정 보기" : "일정 등록"}</button></div></section>
    </div>
  </section>;
}
