// "마루에게 물어보기"의 서버 호출과, 마루가 뽑은 일정을 캘린더 일정으로 바꾸는 기능입니다.
import { apiRequest } from "../../utils/apiClient.js";
import { safeExternalUrl } from "../../data/policyLibraryUtils.js";

const path = "/api/my/maru/assistant";
export const MAX_QUESTION = 500;
const MAX_HISTORY = 6;
const MAX_HISTORY_TEXT = 600;
const links = new Set(["property", "policy", "contract", "checklist"]);

function readUsage(value) {
  const { limit, remaining, resetInSeconds } = value ?? {};
  if (![limit, remaining, resetInSeconds].every(Number.isInteger)) throw new Error("남은 질문 횟수를 확인하지 못했어요.");
  return { limit, remaining, resetInSeconds };
}

const isDate = (value) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value ?? "")) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
};
const isTime = (value) => /^([01]\d|2[0-3]):[0-5]\d$/.test(value ?? "");

// 입주 예정일(kind: "move")로는 만들지 않습니다. 바뀌면 이사 체크리스트까지 달라지므로 캘린더에서만 정합니다.
export function toScheduleEntry(raw, id) {
  const title = typeof raw?.title === "string" ? raw.title.trim().slice(0, 40) : "";
  if (!title || !isDate(raw.date)) return null;
  const time = isTime(raw.time) ? raw.time : "";
  return {
    id,
    date: raw.date,
    endDate: isDate(raw.end_date) && raw.end_date > raw.date ? raw.end_date : "",
    time,
    endTime: time && isTime(raw.end_time) && raw.end_time > time ? raw.end_time : "",
    title,
    memo: typeof raw.memo === "string" ? raw.memo.trim().slice(0, 300) : "",
    color: "charcoal",
  };
}

export const isSameSchedule = (a, b) => a.date === b.date && (a.time || "") === (b.time || "") && a.title === b.title;
export const looksLikeMoveDay = (entry) => /입주|이삿날|이사\s*(당일|날|하는 날)?$/.test(entry.title);

const texts = (value) => (Array.isArray(value) ? value.filter((item) => typeof item === "string" && item.trim()) : []);

// 정책 추천 결과입니다. 기준이 된 내 정보(basis)는 화면에만 보여 주고 대화 기록으로는 다시 보내지 않습니다.
function readPolicies(value) {
  if (!["ok", "empty", "needs_region"].includes(value?.status)) return null;
  return {
    status: value.status,
    basis: texts(value.basis),
    missing: texts(value.missing),
    items: (Array.isArray(value.items) ? value.items : [])
      .filter((item) => typeof item?.id === "string" && typeof item.title === "string" && item.title.trim())
      .map((item) => ({ id: item.id, title: item.title.trim(), url: safeExternalUrl(item.url), checks: texts(item.checks) })),
  };
}

export async function loadMaruUsage(signal, request = apiRequest) {
  return readUsage(await request(`${path}/usage`, { signal }));
}

export async function askMaru({ message, history = [], newId, signal }, request = apiRequest) {
  const result = await request(path, {
    method: "POST", signal,
    body: JSON.stringify({
      message: message.trim(),
      history: history.slice(-MAX_HISTORY).map(({ role, text }) => ({ role, text: text.slice(0, MAX_HISTORY_TEXT) })),
    }),
  });
  const answer = result?.answer;
  if (typeof answer?.reply !== "string" || !answer.reply.trim() || !Array.isArray(answer.schedules)) {
    throw new Error("마루의 답변을 읽지 못했어요.");
  }
  return {
    reply: answer.reply.trim(),
    schedules: answer.schedules.map((item) => toScheduleEntry(item, newId())).filter(Boolean),
    link: links.has(answer.link) ? answer.link : null,
    policies: readPolicies(answer.policies),
    usage: readUsage(result.usage),
  };
}

export const formatWait = (seconds) => `약 ${Math.max(1, Math.ceil(seconds / 60))}분 뒤`;

export function maruAskErrorMessage(error) {
  if (error?.status === 401) return "로그인이 만료됐어요. 다시 로그인해 주세요.";
  if (error?.code === "ASSISTANT_LIMIT") return "이번에 쓸 수 있는 질문을 모두 사용했어요.";
  if (error?.code === "USER_BUSY") return "이전 질문에 답하고 있어요. 잠시 후 다시 보내 주세요.";
  if (error?.code === "SERVICE_NOT_CONFIGURED") return "마루 연결 설정이 준비되지 않았어요.";
  if (error?.status === 504) return "답변이 늦어지고 있어요. 잠시 후 다시 보내 주세요.";
  return "지금은 마루가 답할 수 없어요. 잠시 후 다시 보내 주세요.";
}
