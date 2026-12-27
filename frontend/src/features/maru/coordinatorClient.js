import { apiRequest } from "../../utils/apiClient.js";

const base = "/api/my/maru/conversations";
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const statuses = new Set(["ok", "empty", "needs_input", "needs_confirmation", "waiting", "stale", "error"]);
const candidateStatuses = new Set(["MATCHED", "NEEDS_REVIEW", "NOT_MATCHED"]);
const transportModes = new Set(["CAR", "BUS_ONLY", "SUBWAY_ONLY", "TRANSIT"]);

function normalizeCommuteConditions({ transportMode, maxCommuteMinutes, maxStraightLineDistanceMeters }) {
  const conditions = {};
  if (transportMode != null) {
    if (!transportModes.has(transportMode)) throw new Error("교통수단을 다시 선택해 주세요.");
    conditions.transportMode = transportMode;
  }
  for (const [key, value] of Object.entries({ maxCommuteMinutes, maxStraightLineDistanceMeters })) {
    if (value == null) continue;
    if (!Number.isInteger(value) || value < 1 || value > 2147483647) {
      throw new Error("통근 시간과 직선거리 상한은 양의 정수로 입력해 주세요.");
    }
    conditions[key] = value;
  }
  return conditions;
}

export function workplaceSelectionFromCity(city) {
  const name = city?.workplaceName?.trim();
  const [latitude, longitude] = city?.work ?? [];
  const area = city?.searchAreaCode ?? "ALL";
  if (!name || name.length > 100 || !Number.isFinite(latitude) || Math.abs(latitude) > 90
      || !Number.isFinite(longitude) || Math.abs(longitude) > 180 || !/^(ALL|\d{2}|\d{5}|\d{10})$/.test(area)) {
    throw new Error("검색 결과에서 정확한 근무지를 다시 선택해 주세요.");
  }
  return Object.freeze({ workplaceName: name, workplaceLatitude: latitude, workplaceLongitude: longitude, searchAreaCode: area });
}

export function commuteCandidateRows(data) {
  if (data?.stage !== "COMMUTE" || !Array.isArray(data.candidates)) {
    throw new Error("1차 지역 후보의 응답 형식을 확인하지 못했어요.");
  }
  return data.candidates.map(candidate => {
    if (!candidate?.regionCode || !candidate.name || !candidateStatuses.has(candidate.status)
        || !Number.isFinite(candidate.latitude) || Math.abs(candidate.latitude) > 90
        || !Number.isFinite(candidate.longitude) || Math.abs(candidate.longitude) > 180) {
      throw new Error("1차 지역 후보의 위치 정보를 확인하지 못했어요.");
    }
    return {
      regionCode: candidate.regionCode, name: candidate.name,
      at: [candidate.latitude, candidate.longitude], status: candidate.status,
      commute: candidate.commute?.minutes ?? null,
      distance: candidate.commute?.straightLineDistanceMeters,
      transfers: candidate.commute?.transfers, source: candidate.commute?.source,
      commuteLookupStatus: candidate.commute?.lookupStatus,
      conditionChecks: [], failures: [], reviews: [], scoreReasons: [], facilities: [], walkingEvidence: {},
    };
  });
}

/** One in-memory conversation per selected workplace. Never fetches map/geocoding APIs. */
export function createCoordinatorSession({ request = apiRequest, createId = () => crypto.randomUUID() } = {}) {
  let current = null;
  const scopes = new Map();
  const aborted = () => new DOMException("이전 근무지의 요청을 취소했어요.", "AbortError");
  const active = (scope, signal) => {
    if (current !== scope || signal.aborted) throw aborted();
  };
  function selectWorkplace(city) {
    const selection = workplaceSelectionFromCity(city);
    const key = JSON.stringify(selection);
    if (current?.key === key) return;
    current?.controller?.abort();
    current = scopes.get(key) ?? {
      key, selection, commute: {}, conversationId: null, revision: 0,
      needsRestore: true, pending: null, busy: false,
    };
    scopes.set(key, current);
    if (current.conversationId && !current.pending) current.needsRestore = true;
  }
  function clear() {
    current?.controller?.abort();
    current = null;
    scopes.clear();
  }
  async function restore(scope, signal) {
    const result = await request(`${base}/${scope.conversationId}`, { signal });
    active(scope, signal);
    if (result?.conversation_id !== scope.conversationId || !Number.isInteger(result.revision) || result.revision < 0
        || !result.conditions || typeof result.conditions !== "object" || Array.isArray(result.conditions)) {
      throw new Error("대화의 최신 상태를 확인하지 못했어요. 다시 시도해 주세요.");
    }
    scope.revision = result.revision;
    scope.needsRestore = false;
    return result;
  }
  async function send(message, { signal, decision, commute } = {}) {
    const scope = current;
    if (!scope) throw new Error("먼저 근무지를 선택해 주세요.");
    if (scope.busy) throw new Error("이전 답변을 확인하고 있어요.");
    if (typeof message !== "string" || !message.trim() || message.trim().length > 2000) {
      throw new Error("답변은 1~2000자로 입력해 주세요.");
    }
    if (signal?.aborted) throw aborted();
    if (commute !== undefined) {
      const nextCommute = normalizeCommuteConditions(commute ?? {});
      if (JSON.stringify(nextCommute) !== JSON.stringify(scope.commute)) {
        scope.commute = nextCommute;
        scope.pending = null;
      }
    }
    const controller = new AbortController();
    const cancel = () => controller.abort();
    signal?.addEventListener("abort", cancel, { once: true });
    scope.controller = controller;
    scope.busy = true;
    try {
      if (!scope.conversationId) {
        const created = await request(base, { method: "POST", body: "{}", signal: controller.signal });
        active(scope, controller.signal);
        if (!uuid.test(created?.conversation_id ?? "") || !Number.isInteger(created.revision) || created.revision < 0) {
          throw new Error("대화를 시작하지 못했어요. 다시 시도해 주세요.");
        }
        scope.conversationId = created.conversation_id;
        scope.revision = created.revision;
        scope.needsRestore = false;
      }
      const text = message.trim();
      if (scope.pending?.message !== text || scope.pending?.decision !== decision) scope.pending = null;
      if (!scope.pending) {
        if (scope.needsRestore) await restore(scope, controller.signal);
        const body = {
          requestId: createId(), expectedRevision: scope.revision, message: text,
          workplaceSelection: scope.selection, ...scope.commute,
        };
        if (decision) body.conditionDecision = decision;
        scope.pending = { message: text, decision, body };
      }
      const pending = scope.pending;
      if (!pending.reply) {
        const reply = await request(`${base}/${scope.conversationId}/turns`, {
          method: "POST", body: JSON.stringify(pending.body), signal: controller.signal,
        });
        active(scope, controller.signal);
        if (reply?.conversation_id !== scope.conversationId || reply.request_id !== pending.body.requestId
            || !statuses.has(reply.status) || !Number.isInteger(reply.revision) || reply.revision < scope.revision) {
          throw new Error("대화 응답의 요청 정보를 확인하지 못했어요.");
        }
        pending.reply = reply;
      }
      const reply = pending.reply;
      const hasCommuteResult = reply.data?.stage === "COMMUTE" && ["ok", "empty"].includes(reply.status);
      const { transportMode, maxCommuteMinutes, maxStraightLineDistanceMeters } = pending.body;
      if (hasCommuteResult && pending.message === "동네 추천" && !pending.decision && transportMode
          && (maxCommuteMinutes != null || maxStraightLineDistanceMeters != null)) {
        const rows = commuteCandidateRows(reply.data);
        scope.revision = reply.revision;
        scope.needsRestore = false;
        scope.pending = null;
        return { reply, rows, conditions: {
          transport_mode: transportMode,
          max_commute_minutes: maxCommuteMinutes ?? null,
        } };
      }
      // Keep the revision dirty until the conditions for this reply are loaded.
      scope.needsRestore = true;
      const conversation = await restore(scope, controller.signal);
      if (conversation.revision !== pending.reply.revision) {
        scope.pending = null;
        throw new Error("다른 요청으로 대화가 변경됐어요. 최신 조건으로 다시 요청해 주세요.");
      }
      const rows = hasCommuteResult ? commuteCandidateRows(reply.data) : [];
      scope.pending = null;
      return { reply, conditions: conversation.conditions, rows };
    } catch (error) {
      if ([401, 404, 409].includes(error.status)) {
        scope.pending = null;
        scope.needsRestore = true;
        if (error.status !== 409) scope.conversationId = null;
      }
      throw error;
    } finally {
      signal?.removeEventListener("abort", cancel);
      scope.busy = false;
      if (scope.controller === controller) scope.controller = null;
    }
  }
  return { selectWorkplace, send, clear };
}
