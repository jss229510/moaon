import asyncio
import hashlib
import json
import logging
import time
from datetime import date
from uuid import UUID

from pydantic import ValidationError

from .agents import AgentRegistry
from .errors import CoordinationError
from .gateway import Principal
from .models import Agent, AgentCall, CachedResult, Conditions, Context, Intent, Reply, Turn
from .store import SavedReply

LOG = logging.getLogger("maru.execution")
ROUTES = {
    Intent.NEIGHBORHOOD: Agent.NEIGHBORHOOD, Intent.PROPERTY_SEARCH: Agent.PROPERTY,
    Intent.COMPARE: Agent.COMPARE, Intent.POLICY: Agent.POLICY,
    Intent.DOCUMENT: Agent.DOCUMENT, Intent.SCHEDULE: Agent.MANAGEMENT,
    Intent.NOTIFICATIONS: Agent.MANAGEMENT,
}
DEPENDENCIES = {
    Agent.NEIGHBORHOOD: {"region", "workplace", "deposit_won", "monthly_rent_won", "lease_type", "room_type", "max_commute_minutes", "transport_mode"},
    Agent.PROPERTY: {"region", "deposit_won", "monthly_rent_won", "lease_type", "room_type"},
    Agent.COMPARE: set(), Agent.POLICY: set(Conditions.model_fields) - {"workplace", "max_commute_minutes", "transport_mode", "move_date"},
    Agent.OCR: set(), Agent.DOCUMENT: {"lease_type"}, Agent.MANAGEMENT: {"move_date"},
}
QUESTIONS = {
    "region": "어느 지역에서 집을 찾을까요?", "workplace": "근무지나 통학지를 알려주세요.",
    "deposit_won": "보증금 예산을 알려주세요.", "monthly_rent_won": "월세 예산을 알려주세요.",
    "lease_type": "월세와 전세 중 어떤 계약을 원하시나요?", "transport_mode": "어떤 교통수단으로 통근하시나요?",
    "max_commute_minutes": "편도 통근시간은 최대 몇 분을 원하시나요?",
    "workplace_coordinates": "근무지 검색에서 위치를 확정해 주세요. 주소만으로 좌표를 추측하지 않아요.",
    "selected_property": "먼저 1단계에서 분석할 주거지를 선택해 주세요.",
    "property_ids": "비교할 주거지를 2~3개 선택해 주세요.", "document_id": "분석할 서류를 업로드하고 선택해 주세요.",
}


def fingerprint(value) -> str:
    if hasattr(value, "model_dump"):
        value = value.model_dump(mode="json")
    return hashlib.sha256(json.dumps(value, sort_keys=True, ensure_ascii=False, separators=(",", ":"), default=str).encode()).hexdigest()


class Orchestrator:
    def __init__(self, store, gateway, interpreter, agents: AgentRegistry, *, deadline=25):
        self.store, self.gateway, self.interpreter, self.agents = store, gateway, interpreter, agents
        self.deadline = deadline

    async def _context(self, principal):
        try:
            async with asyncio.timeout(self.deadline):
                context = await self.gateway.snapshot(principal)
                return Context.model_validate(context.model_dump(mode="json"))
        except TimeoutError:
            raise CoordinationError("SPRING_TIMEOUT", 503, True) from None
        except (ValidationError, ValueError, TypeError):
            raise CoordinationError("SPRING_CONTEXT_INVALID", 502) from None

    async def restore(self, principal, conversation):
        # Build a current read view without overwriting an in-flight turn's state.
        try:
            async with asyncio.timeout(6):
                await self.gateway.authorize(principal)
        except TimeoutError:
            raise CoordinationError("USER_AUTH_UNAVAILABLE", 503, True) from None
        state = await asyncio.to_thread(self.store.read, principal.owner, conversation)
        context = await self._context(principal)
        self._sync(state, context)
        if not context.income_consent and state.pending_conditions is not None:
            if state.pending_conditions.income_won is not None or state.pending_conditions.income_basis is not None:
                state.pending_conditions = None
        return state

    def _receipt_context(self, context):
        return fingerprint({"snapshot": context.model_dump(mode="json"),
                            "adapters": {agent.value: self.agents.version(agent) for agent in Agent}})

    async def turn(self, principal: Principal, conversation: UUID, turn: Turn) -> Reply:
        # Authenticate even idempotent replays; expired JWTs cannot retrieve cached replies.
        try:
            async with asyncio.timeout(6):
                await self.gateway.authorize(principal)
        except TimeoutError:
            raise CoordinationError("USER_AUTH_UNAVAILABLE", 503, True) from None
        claimed = await asyncio.to_thread(self.store.claim, principal.owner, conversation, turn.request_id, turn.expected_revision, fingerprint(turn))
        if isinstance(claimed, SavedReply):
            state = await asyncio.to_thread(self.store.read, principal.owner, conversation)
            context = await self._context(principal)
            self._sync(state, context)
            if (claimed.context_fingerprint and claimed.context_fingerprint == self._receipt_context(context)
                    and claimed.reply.revision == state.revision):
                return claimed.reply
            return self._reply(state, turn, Intent.UNCLEAR, "stale", "저장된 응답 이후 조건이나 동의 상태가 변경됐어요. 새 요청으로 다시 확인해 주세요.", error_code="CONTEXT_CHANGED", retryable=True)
        state, generation = claimed
        started = time.monotonic()
        result = None
        receipt_context = ""
        try:
            async with asyncio.timeout(self.deadline):
                context = await self.gateway.snapshot(principal)
                context = Context.model_validate(context.model_dump(mode="json"))
                receipt_context = self._receipt_context(context)
                self._sync(state, context)
                result = await self._execute(state, context, turn)
                # Reject a late result if Spring changed property, document or relevant conditions.
                latest = await self.gateway.snapshot(principal)
                if fingerprint(context) != fingerprint(latest):
                    self._sync(state, latest)
                    result = self._reply(state, turn, Intent.UNCLEAR, "stale", "주거 조건이나 선택한 자료가 변경됐어요. 최신 정보로 다시 요청해 주세요.", error_code="CONTEXT_CHANGED", retryable=True)
        except TimeoutError:
            result = self._reply(state, turn, Intent.UNCLEAR, "error", "처리 시간이 초과됐어요. 잠시 후 다시 시도해 주세요.", error_code="EXECUTION_TIMEOUT", retryable=True)
        except CoordinationError as error:
            result = self._reply(state, turn, Intent.UNCLEAR, "error", "요청을 완료하지 못했어요. 연결 상태나 필요한 정보를 확인해 주세요.", error_code=error.code, retryable=error.retryable)
        except (ValidationError, ValueError, TypeError):
            result = self._reply(state, turn, Intent.UNCLEAR, "error", "입력이나 응답 형식을 확인해 주세요.", error_code="INVALID_DATA")
        except asyncio.CancelledError:
            await asyncio.to_thread(self.store.release, principal.owner, conversation, generation)
            raise
        except Exception:
            result = self._reply(state, turn, Intent.UNCLEAR, "error", "요청을 완료하지 못했어요.", error_code="EXECUTION_FAILED")
        state.revision += 1
        result.revision = state.revision
        result.condition_version = state.condition_version
        result.stage = state.stage
        state.summary = f"intent={result.intent}; status={result.status}; stage={state.stage}"
        try:
            await asyncio.to_thread(self.store.finish, principal.owner, state, turn.request_id, generation, result, receipt_context)
        except BaseException:
            await asyncio.to_thread(self.store.release, principal.owner, conversation, generation)
            raise
        # No user identifier, prompt, token, file name, income or agent data in logs.
        LOG.info("execution request=%s intent=%s status=%s code=%s elapsed_ms=%d", turn.request_id, result.intent, result.status, result.error_code, (time.monotonic()-started)*1000)
        return result

    @staticmethod
    def _sync(state, context):
        spring = context.conditions.model_dump(mode="json")
        if not context.income_consent:
            spring["income_won"] = None
            spring["income_basis"] = None
        previous = state.spring_conditions.model_dump(mode="json")
        updates = {key: value for key, value in spring.items() if value != previous[key]}
        merged = state.conditions.model_dump(mode="json") | updates
        if not context.income_consent:
            merged["income_won"] = None
            merged["income_basis"] = None
        changed = {key for key, value in merged.items() if value != state.conditions.model_dump(mode="json")[key]}
        if changed:
            state.conditions = Conditions.model_validate(merged)
            state.condition_version += 1
            state.pending_conditions = None
            for key in list(state.result_cache):
                if DEPENDENCIES[state.result_cache[key].agent] & changed:
                    del state.result_cache[key]
        # Resource changes invalidate only results that depend on those resources.
        selected = next((item for item in context.properties if item.id == context.selected_property_id), None)
        resources = fingerprint(selected)
        if state.context_fingerprint and state.context_fingerprint != resources:
            for key in list(state.result_cache):
                if state.result_cache[key].agent in {Agent.POLICY, Agent.DOCUMENT, Agent.OCR}:
                    del state.result_cache[key]
        properties = fingerprint([item.model_dump(mode="json") for item in context.properties])
        documents = fingerprint([item.model_dump(mode="json") for item in context.documents])
        for key in list(state.result_cache):
            agent = state.result_cache[key].agent
            if (state.properties_fingerprint != properties and agent == Agent.COMPARE) or (state.documents_fingerprint != documents and agent in {Agent.OCR, Agent.DOCUMENT}):
                del state.result_cache[key]
        state.context_fingerprint = resources
        state.properties_fingerprint = properties
        state.documents_fingerprint = documents
        state.spring_conditions = Conditions.model_validate(spring)
        state.spring_conditions_fingerprint = fingerprint(spring)
        state.stage = context.stage

    @staticmethod
    def _clear_task(state):
        state.pending_intent = None
        state.pending_document_id = None
        state.pending_property_ids = []
        state.pending_missing_fields = []
        state.pending_refresh = False

    @staticmethod
    def _task_changed(state, turn, intent):
        return (state.pending_intent != intent
                or (intent == Intent.DOCUMENT and turn.document_id is not None and turn.document_id != state.pending_document_id)
                or (intent == Intent.COMPARE and bool(turn.property_ids) and turn.property_ids != state.pending_property_ids))

    def _prepare_task(self, state, context, turn, intent):
        if self._task_changed(state, turn, intent):
            self._clear_task(state)
        state.pending_intent = intent
        if intent == Intent.DOCUMENT:
            document_id = turn.document_id or state.pending_document_id
            if document_id and not any(item.id == document_id for item in context.documents):
                self._clear_task(state)
                state.pending_conditions = None
                raise CoordinationError("DOCUMENT_NOT_FOUND", 404)
            state.pending_document_id = document_id
        if intent == Intent.COMPARE and turn.property_ids:
            state.pending_property_ids = list(turn.property_ids)
        state.pending_refresh = state.pending_refresh or turn.refresh
        if state.pending_refresh:
            # Persist refresh intent before any agent call or confirmation wait.
            # Exceptions cannot leave an earlier success available as a fallback.
            state.result_cache.pop(ROUTES[intent].value, None)

    def _finish_agent_reply(self, state, reply):
        if reply.status != "ok" and state.pending_intent in ROUTES:
            # A refresh that needs more input (or is now empty) supersedes an
            # earlier successful result; it must not bypass the pending task.
            state.result_cache.pop(ROUTES[state.pending_intent].value, None)
        if reply.status == "needs_input":
            state.pending_missing_fields = list(reply.missing_fields)
        elif reply.status in ("ok", "empty"):
            self._clear_task(state)

    async def _execute(self, state, context, turn):
        if turn.condition_decision == "cancel":
            state.pending_conditions = None
            self._clear_task(state)
            return self._reply(state, turn, Intent.CONDITIONS, "ok", "대기 중인 작업과 조건 변경을 취소했어요. 기존 조건은 유지할게요.")
        parsed = None
        if state.pending_conditions is not None and turn.condition_decision != "confirm":
            parsed = await self.interpreter.interpret(turn.message, state.conditions.model_copy(deep=True), income_consent=context.income_consent)
            from .models import Interpretation
            parsed = Interpretation.model_validate(parsed.model_dump(mode="json"))
            if parsed.intent in ROUTES and self._task_changed(state, turn, parsed.intent):
                state.pending_conditions = None
                self._clear_task(state)
        if state.pending_conditions is not None:
            if not context.income_consent and any(
                getattr(state.pending_conditions, field) is not None for field in ("income_won", "income_basis")
            ):
                state.pending_conditions = None
                self._clear_task(state)
                return self._reply(state, turn, Intent.CHANGE_CONDITIONS, "needs_input", "소득 정보 동의가 없어 대기 중인 조건 변경을 취소했어요. 동의 확인 후 다시 알려주세요.", missing_fields=["income_consent"])
            if turn.condition_decision != "confirm":
                return self._reply(state, turn, Intent.CHANGE_CONDITIONS, "needs_confirmation", "기존 조건을 바꿀지 확인해 주세요.", data={"proposed_conditions": state.pending_conditions.model_dump(mode="json", exclude_none=True)})
            interpretation_intent = state.pending_intent or Intent.CONDITIONS
            if interpretation_intent in ROUTES:
                self._prepare_task(state, context, turn, interpretation_intent)
            proposed = state.pending_conditions
            state.pending_conditions = None
            if proposed.move_date is not None and proposed.move_date < date.today():
                state.pending_missing_fields = ["move_date"]
                return self._reply(state, turn, interpretation_intent, "needs_input", "입주 희망일이 지났어요. 오늘 이후의 날짜로 다시 알려주세요.", missing_fields=["move_date"])
            self._apply(state, proposed)
        else:
            if parsed is None:
                parsed = await self.interpreter.interpret(turn.message, state.conditions.model_copy(deep=True), income_consent=context.income_consent)
            # An injected interpreter cannot bypass the same schema as the real LLM.
            from .models import Interpretation
            parsed = Interpretation.model_validate(parsed.model_dump(mode="json"))
            interpretation_intent = parsed.intent
            if parsed.intent in (Intent.UNSUPPORTED, Intent.CHAT, Intent.HELP, Intent.PREVIOUS, Intent.UNCLEAR):
                parsed.updates = Conditions()
            task_intent = parsed.intent if parsed.intent in ROUTES else state.pending_intent if parsed.intent in (Intent.CONDITIONS, Intent.CHANGE_CONDITIONS) else None
            if task_intent is not None:
                self._prepare_task(state, context, turn, task_intent)
            updates = parsed.updates.model_dump(mode="json", exclude_none=True)
            if {"income_won", "income_basis"} & updates.keys() and not context.income_consent:
                return self._reply(state, turn, parsed.intent, "needs_input", "소득 정보를 사용하려면 먼저 서비스에서 정보 제공 동의를 확인해 주세요.", missing_fields=["income_consent"])
            if "move_date" in updates:
                if date.fromisoformat(updates["move_date"]) < date.today():
                    state.pending_missing_fields = ["move_date"]
                    return self._reply(state, turn, parsed.intent, "needs_input", "입주 희망일을 오늘 이후의 날짜로 알려주세요.", missing_fields=["move_date"])
            current = state.conditions.model_dump(mode="json")
            conflicts = [key for key, value in updates.items() if current[key] is not None and current[key] != value]
            proposed = Conditions.model_validate(current | updates)
            if conflicts:
                state.pending_conditions = proposed
                state.pending_intent = parsed.intent if parsed.intent in ROUTES else state.pending_intent
                return self._reply(state, turn, parsed.intent, "needs_confirmation", "기존 조건과 다른 정보가 있어요. 변경할 내용을 확인해 주세요.", data={"changed_fields": conflicts, "proposed_conditions": updates})
            self._apply(state, proposed)
            if parsed.intent in (Intent.CONDITIONS, Intent.CHANGE_CONDITIONS) and state.pending_intent:
                interpretation_intent = state.pending_intent
        intent = interpretation_intent
        if intent == Intent.PREVIOUS:
            state.result_cache = {
                key: value for key, value in state.result_cache.items()
                if time.time()-value.created_at < 300 and value.adapter_versions == self._adapter_versions(value.agent)
            }
            return self._reply(state, turn, intent, "ok" if state.result_cache else "empty", "현재 입력 기준으로 유효한 이전 결과입니다." if state.result_cache else "현재 조건에 맞는 이전 결과가 없어요.", data={"results": [item.data for item in state.result_cache.values()]})
        agent = ROUTES.get(intent)
        if agent is None:
            messages = {
                Intent.CHAT: "안녕하세요. 주거 조건을 정하거나 동네·매물·정책·계약 준비를 도와드릴게요.",
                Intent.CONDITIONS: "주거 조건을 확인했어요. 동네 추천이나 정책 분석 등 원하는 작업을 알려주세요.",
                Intent.CHANGE_CONDITIONS: "주거 조건을 변경했어요. 필요한 작업을 이어갈 수 있어요.",
                Intent.UNSUPPORTED: "주거 탐색·정책·계약·일정 관리 범위에서 도와드릴 수 있어요.",
                Intent.HELP: "동네 추천, 매물 비교, 주거지원 분석, 서류 분석, 일정 확인 중 필요한 작업을 알려주세요.",
                Intent.UNCLEAR: "동네 추천, 매물 비교, 정책 분석 중 어떤 도움이 필요하신가요?",
            }
            return self._reply(state, turn, intent, "needs_input" if intent == Intent.UNCLEAR else "ok", messages[intent])
        selected = next((item for item in context.properties if item.id == context.selected_property_id), None)
        missing = [field for field in state.pending_missing_fields if field in Conditions.model_fields and getattr(state.conditions, field) is None]
        if agent in (Agent.NEIGHBORHOOD, Agent.PROPERTY):
            fields = ["deposit_won", "lease_type"]
            fields += ["workplace", "max_commute_minutes", "transport_mode"] if agent == Agent.NEIGHBORHOOD else ["region"]
            if state.conditions.lease_type == "MONTHLY":
                fields.append("monthly_rent_won")
            missing += [key for key in fields if getattr(state.conditions, key) is None]
            if agent == Agent.NEIGHBORHOOD and not context.workplace_coordinates_verified:
                missing.append("workplace_coordinates")
        if agent in (Agent.POLICY, Agent.DOCUMENT) and selected is None:
            missing.append("selected_property")
        property_ids = state.pending_property_ids if agent == Agent.COMPARE else []
        properties = [item for item in context.properties if item.id in property_ids]
        if agent == Agent.COMPARE and (len(properties) < 2 or len(properties) != len(property_ids)):
            missing.append("property_ids")
        if agent != Agent.DOCUMENT:
            state.pending_document_id = None
        document_id = turn.document_id or state.pending_document_id
        document = next((item for item in context.documents if item.id == document_id), None)
        if agent == Agent.DOCUMENT and document is None:
            if document_id:
                state.pending_document_id = None
                raise CoordinationError("DOCUMENT_NOT_FOUND", 404)
            missing.append("document_id")
        if agent == Agent.DOCUMENT and document is not None:
            state.pending_document_id = document.id
            if not document.can_analyze():
                # OCR-only requests need neither property details nor a cached AI result.
                missing = [field for field in missing if field != "selected_property"]
        if missing:
            state.pending_intent = intent
            missing = list(dict.fromkeys(missing))
            return self._reply(state, turn, intent, "waiting" if "selected_property" in missing or "document_id" in missing else "needs_input", " ".join(QUESTIONS.get(key, key) for key in missing[:3]), missing_fields=missing)
        minimal = Conditions.model_validate({key: getattr(state.conditions, key) for key in DEPENDENCIES[agent]})
        call = AgentCall(request_id=turn.request_id, conversation_id=state.id, condition_version=state.condition_version,
                         agent=agent, intent=intent, conditions=minimal,
                         property=selected if agent == Agent.POLICY or (agent == Agent.DOCUMENT and document.can_analyze()) else None,
                         properties=properties if agent == Agent.COMPARE else [], document=document if agent == Agent.DOCUMENT else None)
        key = agent.value
        inputs = call.model_dump(mode="json", exclude={"request_id", "conversation_id", "condition_version"})
        versions = self._adapter_versions(agent)
        inputs["adapter_versions"] = versions
        cache_key = fingerprint(inputs)
        cached = state.result_cache.get(key)
        if (not state.pending_refresh and cached and cached.fingerprint == cache_key
                and (agent != Agent.DOCUMENT or document.can_analyze()) and time.time()-cached.created_at < 300):
            self._clear_task(state)
            return self._reply(state, turn, intent, "ok", "같은 입력으로 확인한 결과를 다시 보여드릴게요.", data=cached.data)
        if agent == Agent.DOCUMENT:
            # OCR is a separate dependency, not a parallel contract-analysis call.
            ocr = call.model_copy(update={"agent": Agent.OCR, "conditions": Conditions()})
            ocr_reply = await self.agents.execute(ocr)
            if ocr_reply.status != "ok":
                self._finish_agent_reply(state, ocr_reply)
                return self._reply(state, turn, intent, "needs_input" if ocr_reply.status == "needs_input" else "empty", "서류 인식 결과가 준비되지 않았어요.", missing_fields=ocr_reply.missing_fields)
            if not document.can_analyze():
                self._clear_task(state)
                return self._reply(state, turn, intent, "ok", "문자 인식만 완료했어요. 서류함에서 연결 항목과 분류를 확인해 주세요.",
                                   data={"pages": ocr_reply.data["pages"]})
            call.ocr_artifact_id = ocr_reply.data["artifact_id"]
        reply = await self.agents.execute(call)
        self._finish_agent_reply(state, reply)
        if reply.status == "ok":
            state.result_cache[key] = CachedResult(fingerprint=cache_key, agent=agent, data=reply.data, created_at=time.time(), adapter_versions=versions)
        status = {"ok": "ok", "empty": "empty", "needs_input": "needs_input"}[reply.status]
        message = {"ok": "확인된 구조화 결과입니다. 추가 확인 사항과 근거를 함께 살펴보세요.", "empty": "현재 입력에 맞는 결과가 없어요.", "needs_input": "분석에 필요한 추가 정보를 확인해 주세요."}[status]
        return self._reply(state, turn, intent, status, message, data=reply.data, missing_fields=reply.missing_fields)

    def _adapter_versions(self, agent):
        dependencies = (agent, Agent.OCR) if agent == Agent.DOCUMENT else (agent,)
        return {dependency.value: self.agents.version(dependency) for dependency in dependencies}

    @staticmethod
    def _apply(state, conditions):
        changed = {key for key, value in conditions.model_dump().items() if value != getattr(state.conditions, key)}
        if changed:
            state.conditions = conditions
            state.condition_version += 1
            for key in list(state.result_cache):
                if DEPENDENCIES[state.result_cache[key].agent] & changed:
                    del state.result_cache[key]

    @staticmethod
    def _reply(state, turn, intent, status, message, **kwargs):
        return Reply(conversation_id=state.id, request_id=turn.request_id, revision=state.revision,
                     condition_version=state.condition_version, stage=state.stage, intent=intent,
                     status=status, message=message, **kwargs)
