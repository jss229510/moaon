import asyncio
import hashlib
import json
import logging
import time
from datetime import date
from uuid import UUID

from pydantic import ValidationError

from ocr_agent.service import analyze_document, document_inputs

from .agents import AgentRegistry
from .errors import CoordinationError
from .gateway import Principal, SpringGateway
from .models import Agent, AgentCall, CachedResult, CommuteConditions, CommuteRecommendationRequest, Conditions, Context, Intent, Reply, Turn
from .neighborhood import SpringCommuteClient
from .store import SavedReply

LOG = logging.getLogger("maru.execution")
# 요청 의도에 따라 담당 전문 에이전트를 선택한다.
ROUTES = {
    Intent.NEIGHBORHOOD: Agent.NEIGHBORHOOD, Intent.PROPERTY_SEARCH: Agent.PROPERTY,
    Intent.COMPARE: Agent.COMPARE, Intent.POLICY: Agent.POLICY,
    Intent.DOCUMENT: Agent.DOCUMENT, Intent.SCHEDULE: Agent.MANAGEMENT,
    Intent.NOTIFICATIONS: Agent.MANAGEMENT,
}
# 조건이 바뀌면 영향을 받는 이전 결과를 다시 계산하도록 연결한다.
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
    "selected_property_region": "선택한 주거지의 실제 지역을 확인할 수 없어 정책 분석을 보류했어요.",
    "property_ids": "비교할 주거지를 2~3개 선택해 주세요.", "document_id": "분석할 서류를 업로드하고 선택해 주세요.",
}


def fingerprint(value) -> str:
    if hasattr(value, "model_dump"):
        value = value.model_dump(mode="json")
    return hashlib.sha256(json.dumps(value, sort_keys=True, ensure_ascii=False, separators=(",", ":"), default=str).encode()).hexdigest()


# 인증과 현재 맥락 확인부터 전문 에이전트 실행 및 결과 저장까지 조율한다.
class Orchestrator:
    def __init__(self, store, gateway, interpreter, agents: AgentRegistry, *, deadline=25, commute_client=None):
        self.store, self.gateway, self.interpreter, self.agents = store, gateway, interpreter, agents
        self.deadline = deadline
        self.commute_client = commute_client
        if self.commute_client is None and isinstance(gateway, SpringGateway):
            self.commute_client = SpringCommuteClient(gateway.base_url, gateway.transport)

    async def _context(self, principal):
        try:
            async with asyncio.timeout(self.deadline):
                context = await self.gateway.snapshot(principal)
                return Context.model_validate(context.model_dump(mode="json"))
        except TimeoutError:
            raise CoordinationError("SPRING_TIMEOUT", 503, True) from None
        except (ValidationError, ValueError, TypeError):
            raise CoordinationError("SPRING_CONTEXT_INVALID", 502) from None

    # 저장된 대화를 불러올 때 현재 권한과 동의 상태를 다시 확인한다.
    async def restore(self, principal, conversation):
        # 진행 중인 요청의 상태를 덮어쓰지 않고 현재 조회 결과를 만든다.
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

    def _property_cache_valid(self, region, data):
        validator = getattr(self.agents, "validate_cached_property", None)
        if validator is None:
            return False
        try:
            validator(region, data)
            return True
        except Exception:
            return False

    def _cache_current(self, cached):
        age = time.time() - cached.created_at
        return 0 <= age < 300 and cached.adapter_versions == self._adapter_versions(cached.agent)

    def _previous_receipt_valid(self, state, data, cache_keys):
        results = data.get("results")
        if not isinstance(results, list):
            return False
        if not results and cache_keys is None:
            return True
        if (not isinstance(cache_keys, list) or len(cache_keys) != len(results)
                or any(not isinstance(key, str) for key in cache_keys) or len(set(cache_keys)) != len(cache_keys)):
            return False
        for key, result in zip(cache_keys, results):
            item = state.result_cache.get(key)
            if (item is None or key != item.agent.value or item.data != result or not self._cache_current(item)
                    or (item.agent == Agent.PROPERTY and not self._property_cache_valid(state.conditions.region, item.data))):
                return False
        return True

    # 요청의 중복 여부와 처리권을 확인하고 결과를 저장한다.
    async def turn(self, principal: Principal, conversation: UUID, turn: Turn) -> Reply:
        # 같은 요청의 재응답도 인증해 만료된 JWT로 캐시를 조회하지 못하게 한다.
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
            reply = claimed.reply
            property_replay = reply.intent == Intent.PROPERTY_SEARCH and reply.status == "ok"
            cached_property = state.result_cache.get(Agent.PROPERTY.value) if property_replay else None
            property_valid = (not property_replay or (cached_property is not None
                and cached_property.agent == Agent.PROPERTY and cached_property.data == reply.data
                and self._cache_current(cached_property)
                and self._property_cache_valid(state.conditions.region, cached_property.data)))
            previous_valid = (reply.intent != Intent.PREVIOUS or self._previous_receipt_valid(state, reply.data, claimed.cache_keys))
            empty_replay = reply.status == "empty" and reply.intent in (Intent.PROPERTY_SEARCH, Intent.PREVIOUS)
            valid_start = isinstance(claimed.started, (int, float)) and not isinstance(claimed.started, bool)
            empty_valid = (not empty_replay or (valid_start and 0 <= time.time() - claimed.started < 300))
            if (claimed.context_fingerprint and claimed.context_fingerprint == self._receipt_context(context)
                    and reply.revision == state.revision and previous_valid and property_valid and empty_valid):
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
                # 처리 중 매물, 문서 또는 관련 조건이 바뀌었다면 늦게 도착한 결과를 거부한다.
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
        cache_keys = None
        if result.intent == Intent.PREVIOUS and result.data.get("results") == [item.data for item in state.result_cache.values()]:
            cache_keys = list(state.result_cache)
        try:
            await asyncio.to_thread(self.store.finish, principal.owner, state, turn.request_id, generation, result, receipt_context, cache_keys)
        except BaseException:
            await asyncio.to_thread(self.store.release, principal.owner, conversation, generation)
            raise
        # 로그에 사용자 ID, 프롬프트, 토큰, 파일명, 소득과 에이전트 데이터를 남기지 않는다.
        LOG.info("execution request=%s intent=%s status=%s code=%s elapsed_ms=%d", turn.request_id, result.intent, result.status, result.error_code, (time.monotonic()-started)*1000)
        return result

    @staticmethod
    # 최신 사용자 정보와 저장된 조건을 동기화하고 영향을 받는 결과를 비운다.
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
        # 자료 변경 시 해당 자료에 의존하는 결과만 무효화한다.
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

    # 이어서 처리할 작업과 선택한 문서 또는 매물을 준비한다.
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
            # 호출이나 확인 대기 전에 새로고침 의도를 저장해 이전 성공 결과로 대체하지 않게 한다.
            state.result_cache.pop(ROUTES[intent].value, None)

    def _finish_agent_reply(self, state, reply):
        if reply.status != "ok" and state.pending_intent in ROUTES:
            # 새로고침에 입력이 필요하거나 결과가 비면 이전 성공보다 현재 대기 작업을 우선한다.
            state.result_cache.pop(ROUTES[state.pending_intent].value, None)
        if reply.status == "needs_input":
            state.pending_missing_fields = list(reply.missing_fields)
        elif reply.status in ("ok", "empty"):
            self._clear_task(state)

    # 확인과 취소, 입력 부족, 에이전트 호출 순서에 따라 요청을 처리한다.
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
            # 주입된 해석기도 실제 LLM과 동일한 스키마 검증을 거친다.
            from .models import Interpretation
            parsed = Interpretation.model_validate(parsed.model_dump(mode="json"))
            interpretation_intent = parsed.intent
            if (turn.workplaceSelection is not None and state.pending_intent == Intent.NEIGHBORHOOD
                    and parsed.intent == Intent.UNCLEAR):
                interpretation_intent = Intent.NEIGHBORHOOD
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
        if intent == Intent.NEIGHBORHOOD and turn.workplaceSelection is not None:
            return await self._recommend_commute(state, turn)
        if intent == Intent.PREVIOUS:
            state.result_cache = {
                key: value for key, value in state.result_cache.items()
                if self._cache_current(value)
                and (value.agent != Agent.PROPERTY or self._property_cache_valid(state.conditions.region, value.data))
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
        related_property = selected if agent == Agent.POLICY else None
        if agent == Agent.POLICY and selected is None:
            missing.append("selected_property")
        elif agent == Agent.POLICY and selected.region is None:
            missing.append("selected_property_region")
        property_ids = state.pending_property_ids if agent == Agent.COMPARE else []
        properties = [item for item in context.properties if item.id in property_ids]
        if agent == Agent.COMPARE and (len(properties) < 2 or len(properties) != len(property_ids)):
            missing.append("property_ids")
        document = None
        if agent == Agent.DOCUMENT:
            document_id = turn.document_id or state.pending_document_id
            state.pending_document_id = None
            document, related_property, required = document_inputs(context.documents, document_id, selected)
            state.pending_document_id = document.id if document else None
            missing.extend(required)
        else:
            state.pending_document_id = None
        if missing:
            state.pending_intent = intent
            missing = list(dict.fromkeys(missing))
            return self._reply(state, turn, intent, "waiting" if any(key in missing for key in ("selected_property", "selected_property_region", "document_id")) else "needs_input", " ".join(QUESTIONS.get(key, key) for key in missing[:3]), missing_fields=missing)
        minimal = Conditions.model_validate({key: getattr(state.conditions, key) for key in DEPENDENCIES[agent]})
        call = AgentCall(request_id=turn.request_id, conversation_id=state.id, condition_version=state.condition_version,
                         agent=agent, intent=intent, conditions=minimal,
                         property=related_property, properties=properties if agent == Agent.COMPARE else [],
                         document=document)
        key = agent.value
        inputs = call.model_dump(mode="json", exclude={"request_id", "conversation_id", "condition_version"})
        versions = self._adapter_versions(agent)
        inputs["adapter_versions"] = versions
        cache_key = fingerprint(inputs)
        cached = state.result_cache.get(key)
        if (not state.pending_refresh and cached and cached.fingerprint == cache_key
                and (agent != Agent.PROPERTY or self._property_cache_valid(state.conditions.region, cached.data))
                and (agent != Agent.DOCUMENT or document.can_analyze()) and self._cache_current(cached)):
            self._clear_task(state)
            return self._reply(state, turn, intent, "ok", "같은 입력으로 확인한 결과를 다시 보여드릴게요.", data=cached.data)
        if agent == Agent.DOCUMENT:
            # 백엔드 판독 결과 참조를 확보한 뒤에만 서류 분석 에이전트를 호출한다.
            ocr = call.model_copy(update={"agent": Agent.OCR, "conditions": Conditions()})
            ocr_reply = await self.agents.execute(ocr)
            if ocr_reply.status != "ok":
                self._finish_agent_reply(state, ocr_reply)
                return self._reply(state, turn, intent, ocr_reply.status, "서류 인식 결과가 준비되지 않았어요.",
                                   missing_fields=ocr_reply.missing_fields)
            if not document.can_analyze():
                self._clear_task(state)
                return self._reply(state, turn, intent, "ok", "문자 인식만 완료했어요. 서류함에서 연결 항목과 분류를 확인해 주세요.",
                                   data={"pages": ocr_reply.data["pages"]})
            call.ocr_artifact_id = ocr_reply.data["artifact_id"]
            reply = await analyze_document(self.agents, call)
        else:
            reply = await self.agents.execute(call)
        self._finish_agent_reply(state, reply)
        if reply.status == "ok":
            state.result_cache[key] = CachedResult(fingerprint=cache_key, agent=agent, data=reply.data, created_at=time.time(), adapter_versions=versions)
        status = {"ok": "ok", "empty": "empty", "needs_input": "needs_input"}[reply.status]
        message = {"ok": "확인된 구조화 결과입니다. 추가 확인 사항과 근거를 함께 살펴보세요.", "empty": "현재 입력에 맞는 결과가 없어요.", "needs_input": "분석에 필요한 추가 정보를 확인해 주세요."}[status]
        return self._reply(state, turn, intent, status, message, data=reply.data, missing_fields=reply.missing_fields)

    async def _recommend_commute(self, state, turn):
        mode = turn.transportMode or state.conditions.transport_mode
        minutes = turn.maxCommuteMinutes
        distance = turn.maxStraightLineDistanceMeters
        if minutes is None and distance is None:
            minutes = state.conditions.max_commute_minutes

        missing = []
        if mode is None:
            missing.append("transport_mode")
        if minutes is None and distance is None:
            missing.append("max_commute_minutes")
        if missing:
            state.pending_intent = Intent.NEIGHBORHOOD
            return self._reply(
                state, turn, Intent.NEIGHBORHOOD, "needs_input",
                " ".join(QUESTIONS[field] for field in missing), missing_fields=missing,
            )
        if self.commute_client is None:
            raise CoordinationError("AGENT_UNAVAILABLE", 503)
        selection = turn.workplaceSelection
        request = CommuteRecommendationRequest(
            analysisId=turn.request_id,
            commute=CommuteConditions(
                workplaceName=selection.workplaceName,
                workplaceLatitude=selection.workplaceLatitude,
                workplaceLongitude=selection.workplaceLongitude,
                searchAreaCode=selection.searchAreaCode or "ALL",
                mode=mode,
                maxCommuteMinutes=minutes,
                maxStraightLineDistanceMeters=distance,
            ),
        )
        result = await self.commute_client.recommend(request)
        self._clear_task(state)
        status = "ok" if result.candidates else "empty"
        message = "통근 조건으로 조회한 지역 후보예요." if result.candidates else "조회된 지역 후보가 없어요."
        return self._reply(
            state, turn, Intent.NEIGHBORHOOD, status, message, data=result.model_dump(mode="json"),
        )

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
