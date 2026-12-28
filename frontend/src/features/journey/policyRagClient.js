import { apiRequest } from "../../utils/apiClient.js";

export function policyNoticeId(policyId) {
  return typeof policyId === "string" ? /^lh-([0-9]{1,40})$/.exec(policyId)?.[1] ?? null : null;
}

export function policyRagErrorMessage(error) {
  if (error?.name === "AbortError") return "답변 대기를 중단했어요. 필요하면 다시 질문해 주세요.";
  if (error?.status === 401) return "로그인이 만료됐어요. 다시 로그인해 주세요.";
  if (error?.status === 429) return "요청이 많아요. 잠시 후 다시 질문해 주세요.";
  if (error?.code === "USER_BUSY" || error?.code === "SERVER_BUSY") return "이전 질문을 처리 중이에요. 잠시 후 다시 시도해 주세요.";
  if (error?.code === "SERVICE_NOT_CONFIGURED") return "정책 문서 검색 연결 설정이 준비되지 않았어요.";
  if (error?.code === "AGENT_UNAVAILABLE") return "이 공고의 검색 자료가 아직 준비되지 않았어요. 공식 원문을 확인해 주세요.";
  if (error?.status === 504) return "답변 시간이 초과됐어요. 질문을 좁혀 다시 시도해 주세요.";
  return "공고 답변을 불러오지 못했어요. 연결을 확인하고 다시 시도해 주세요.";
}

export async function askPolicyQuestion({ policyId, question, signal }, request = apiRequest) {
  const panId = policyNoticeId(policyId);
  const text = typeof question === "string" ? question.trim() : "";
  if (!panId) throw new Error("문서 질문은 LH 공고를 선택한 뒤 이용할 수 있어요.");
  if (!text || text.length > 500) throw new Error("질문을 1~500자로 입력해 주세요.");
  const result = await request("/api/my/maru/policies/questions", {
    method: "POST", signal, body: JSON.stringify({ panId, question: text }),
  });
  const validSource = source => source && Number.isInteger(source.id) && source.id > 0
    && Number.isInteger(source.page) && source.page > 0
    && ["eligibility", "documents"].includes(source.type)
    && typeof source.quote === "string" && source.quote.trim().length > 0;
  if (!result || result.pan_id !== panId || !["ok", "empty", "needs_input"].includes(result.status)
    || result.preview !== false || !Array.isArray(result.sources) || result.sources.length > 32
    || !result.sources.every(validSource) || !Array.isArray(result.claims) || result.claims.length > 32
    || !Array.isArray(result.missing_fields) || typeof result.message !== "string") {
    throw new Error("공고 답변의 형식을 확인하지 못했어요.");
  }
  const ids = new Set(result.sources.map(source => source.id));
  if (ids.size !== result.sources.length || result.claims.some(claim => !claim
    || !ids.has(claim.source_id) || typeof claim.sentence !== "string" || !claim.sentence.trim())
    || (result.status === "ok") !== Boolean(result.claims.length)
    || (result.status === "needs_input") !== Boolean(result.missing_fields.length)) {
    throw new Error("공고 답변의 근거를 확인하지 못했어요.");
  }
  return result;
}
