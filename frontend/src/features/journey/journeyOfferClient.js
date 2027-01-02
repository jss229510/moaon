import { apiRequest } from "../../utils/apiClient.js";
import { newTaskId } from "./taskMemory.js";

const base = "/api/my/maru/conversations";

// StrictMode가 마운트 직후 정리한 효과는 그래프를 먼저 재개하지 않도록 전송 전에 취소를 확인한다.
export async function runJourneyEffect(signal, send) {
  await Promise.resolve();
  signal.throwIfAborted();
  return send();
}

// 화면별 작업 ID와 별도로 검색·선택·정책을 잇는 같은 실행 ID를 전달한다.
export async function routeJourney(message, signal, request = apiRequest) {
  const workflowId = newTaskId();
  const route = await request("/api/my/maru/journey/route", {
    method: "POST", signal, body: JSON.stringify({ message, workflowId }),
  });
  return { ...route, workflowId };
}

async function journeyTurn(conversation, revision, selection, signal, request) {
  const requestId = crypto.randomUUID();
  const reply = await request(base + "/" + encodeURIComponent(conversation) + "/journey", {
    method: "POST", signal, body: JSON.stringify({ requestId, expectedRevision: revision, ...selection }),
  });
  if (reply.conversation_id !== conversation || reply.request_id !== requestId || reply.revision !== revision + 1)
    throw new Error("대화 상태가 변경됐어요. 다시 확인해 주세요.");
  if (!["ok", "empty"].includes(reply.status))
    throw new Error(reply.error_code === "AGENT_UNAVAILABLE" ? "매물 또는 정책 에이전트가 아직 연결되지 않았어요." : reply.message);
  return reply;
}

export async function searchJourneyOffers(sessionRef, signal, request = apiRequest, agentRequest) {
  const preparation = await request("/api/my/maru/first-stage-preparation", { signal });
  if (preparation.status !== "ready") throw new Error("기본정보에서 근무 지역을 먼저 입력해 주세요.");
  const session = sessionRef.current ? await request(base + "/" + sessionRef.current, { signal }) :
    await request(base, { method: "POST", body: "{}", signal });
  sessionRef.current = session.conversation_id;
  const selection = {};
  if (agentRequest) {
    const { region, rent_manwon, deposit_manwon, workplace, commute_mode, commute_minutes } = agentRequest;
    selection.searchCriteria = { region, rent_manwon, deposit_manwon, workplace, commute_mode, commute_minutes };
    selection.userRequest = agentRequest.text;
  }
  const reply = await journeyTurn(session.conversation_id, session.revision, selection, signal, request);
  return { conversation: session.conversation_id, search: reply.request_id,
    homes: (reply.data.candidates ?? []).flatMap(candidate => candidate.properties) };
}

export async function analyzeJourneyOffer(home, signal, request = apiRequest, agentRequest) {
  const { conversation, search } = home.agentOffer;
  const session = await request(base + "/" + encodeURIComponent(conversation), { signal });
  const reply = await journeyTurn(conversation, session.revision, { selectedId: home.id, offerRequestId: search, ...policyContext(agentRequest) }, signal, request);
  return policyItems(home, { ...reply.data, policies: reply.data.policies ?? [] });
}

function policyContext(request) {
  if (!request) return {};
  const topic = request.policy_topic || "";
  // 이전 대화는 필수 여부를 저장하지 않았다. 원문에 명시된 월세 한정 요청만 복원한다.
  const required = request.topic_required ?? (
    /^월세(?:\s*지원)?$/.test(topic) &&
    /월세\s*지원만\s*(?:(?:찾아|보여|알려)\s*(?:줘|주세요))?[.!?\s]*$/.test(request.text || "")
  );
  return {
    userRequest: request.text, policyTopic: topic,
    ...(required && { topicRequired: true }),
    ...(request.excluded_topics?.length && { excludedTopics: request.excluded_topics }),
  };
}

export async function analyzeSavedHome(home, signal, request = apiRequest, agentRequest) {
  try {
    const data = await request("/api/my/maru/policies/selected-home", {
      method: "POST", signal, body: JSON.stringify({
        selectedId: home.id, workflowId: agentRequest?.workflowId, ...policyContext(agentRequest),
      }),
    });
    return policyItems(home, data);
  } catch (error) {
    const messages = {
      SPRING_UNAVAILABLE: "정책 자료를 불러올 수 없어요. 수집 상태를 확인한 뒤 다시 시도해 주세요.",
      SELECTED_HOME_CHANGED: "저장된 주거지가 변경됐어요. 선택한 집을 확인하고 다시 시도해 주세요.",
      SELECTED_HOME_REGION_REQUIRED: "선택한 집의 주소에서 시도와 시군구를 확인할 수 없어요.",
      AGENT_UNAVAILABLE: "정책 에이전트가 연결되지 않았어요.",
    };
    if (messages[error.code]) throw new Error(messages[error.code]);
    throw error;
  }
}

function policyItems(home, data) {
  const original = data.selected_property;
  if (!original || original.id !== home.id || (home.agentOffer && original.region !== home.agentRegion) ||
      original.deposit_won !== (home.deposit == null ? null : Math.round(home.deposit * 10000)) ||
      original.monthly_rent_won !== (home.rent == null ? null : Math.round(home.rent * 10000)))
    throw new Error("선택한 매물 정보가 달라졌어요. 1단계에서 다시 선택해 주세요.");
  return data.policies.map(policy => ({
    id: policy.id, title: policy.title, status: { eligible: "조건 충족", needs_check: "추가 확인", ineligible: "조건 미충족" }[policy.eligibility],
    eligibility: policy.checks.join(" · "), benefit: policy.monthly_support_won != null ? "월 " + policy.monthly_support_won.toLocaleString() + "원" : null,
    originalUrl: policy.evidence[0]?.url,
    eligibilityCode: policy.eligibility, stacking: policy.stacking,
    monthlyWon: policy.monthly_support_won, months: policy.support_months, onceWon: policy.one_time_support_won,
  }));
}
