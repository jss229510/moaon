// 고른 집의 이사 준비·입주 후 할 일을 입주 예정일 기준으로 나눕니다. 대시보드와 마루 홈이 함께 씁니다.
import { journeyTasks } from "../../pages/MovingJourneyPage";
import { findMoveSchedule } from "./ScheduleCalendarModal";

const stages = [[4, "이사 준비", "moving"], [5, "입주 후", "move-in"]];

// 입주 전에는 이사 준비, 입주 당일부터는 입주 후 할 일만 돌려줍니다. 입주 예정일이 없으면 둘 다 돌려줍니다.
export function getMoveTasks(plan, home, doneTasks = []) {
  const today = new Date().toLocaleDateString("sv-SE");
  const savedDate = findMoveSchedule(plan?.schedules)?.date ?? plan?.dates?.move ?? "";
  const moveDate = /^\d{4}-\d{2}-\d{2}$/.test(savedDate) ? savedDate : "";
  const movedIn = Boolean(moveDate) && today >= moveDate;
  const diff = moveDate ? Math.round((Date.parse(moveDate) - Date.parse(today)) / 86400000) : 0;
  const all = home ? stages.flatMap(([stage, label, section]) => journeyTasks[stage].map((task) => ({ task, label, section }))) : [];
  const section = !moveDate ? "checklist" : movedIn ? "move-in" : "moving";
  const tasks = moveDate ? all.filter((item) => item.section === section) : all;
  const isPending = (item) => !doneTasks.includes(item.task);
  return {
    moveDate,
    movedIn,
    // 지금 보여 주는 할 일의 체크리스트 탭
    section,
    title: !home || !moveDate ? "" : movedIn ? "입주 후 할 일" : "입주 전 할 일",
    dateLabel: !moveDate ? "" : diff > 0 ? `입주 D-${diff}` : diff === 0 ? "입주 당일" : `입주 후 ${-diff}일`,
    tasks,
    pending: tasks.filter(isPending),
    // 입주 후에도 끝내지 못한 이사 준비 항목은 개수로 알려 놓치지 않게 합니다.
    missedCount: movedIn ? all.filter((item) => item.section === "moving" && isPending(item)).length : 0,
  };
}
