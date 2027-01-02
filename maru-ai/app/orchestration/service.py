# 사용자 대화의 인증·상태·의도·하위 에이전트·캐시를 조율하는 핵심이다.
import asyncio
import hashlib
import json
import logging
import time
from datetime import date
from uuid import UUID, uuid4

from pydantic import ValidationError

from ocr_agent.service import analyze_document, document_inputs

from .first_stage import prepare_first_stage
from .agents import AgentRegistry
from .errors import CoordinationError
from .gateway import Principal, SpringGateway
from .models import Agent, AgentCall, CachedResult, CommuteConditions, CommuteRecommendationRequest, Conditions, Context, Intent, PolicyResult, Recommendation, Reply, SavedHomePolicies, Turn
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
    "selected_property_verified": "예시 매물과 과거 계약 사례는 현재 계약 가능한 주거지로 확인되지 않았어요. 실제 매물을 선택해 주세요.",
    "property_ids": "비교할 주거지를 2~3개 선택해 주세요.", "document_id": "분석할 서류를 업로드하고 선택해 주세요.",
}


def fingerprint(value) -> str:
    # 모델 객체는 표준 JSON 형태로 바꾼 뒤 안정적인 입력 지문을 계산한다.
    if hasattr(value, "model_dump"):
        value = value.model_dump(mode="json")
    return hashlib.sha256(json.dumps(value, sort_keys=True, ensure_ascii=False, separators=(",", ":"), default=str).encode()).hexdigest()


# 인증과 현재 맥락 확인부터 전문 에이전트 실행 및 결과 저장까지 조율한다.
class Orchestrator:
    def __init__(self, store, gateway, interpreter, agents: AgentRegistry, *, deadline=25, commute_client=None):
        self.store, self.gateway, self.interpreter, self.agents = store, gateway, interpreter, agents
        self.deadline = deadline
        self.commute_client = commute_client
        # 실제 Spring 게이트웨이를 사용할 때만 기본 통근 추천 클라이언트를 구성한다.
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
        # 대화 복원 시에도 최신 소득 동의 상태를 다시 확인한다.
        if not context.income_consent and state.pending_conditions is not None:
            # 동의가 철회된 대기 조건에 소득이 있다면 해당 변경안을 제거한다.
            if state.pending_conditions.income_won is not None or state.pending_conditions.income_basis is not None:
                state.pending_conditions = None
        return state

    async def saved_home_policies(self, principal, selected_id, user_request=None, policy_topic=None, excluded_topics=None, *, topic_required=False):
        # 지도에서 담은 집에는 검색 대화 ID가 없다. 서버에 저장된 본인의 현재 선택과 조건만 사용한다.
        def inputs(context):
            matches = [home for home in context.properties if home.id == selected_id]
            if context.selected_property_id != selected_id or len(matches) != 1:
                raise CoordinationError("SELECTED_HOME_CHANGED", 409)
            home = matches[0]
            if home.source_kind == "SAMPLE":
                raise CoordinationError("SAMPLE_HOME", 422)
            criteria = Conditions.model_validate(
                context.conditions.model_dump(include=DEPENDENCIES[Agent.POLICY]))
            criteria.region = home.region
            return home, criteria, context.income_consent

        home, criteria, consent = inputs(await self._context(principal))
        if Agent.POLICY not in self.agents.adapters:
            raise CoordinationError("AGENT_UNAVAILABLE", 503)
        if not home.region:
            raise CoordinationError("SELECTED_HOME_REGION_REQUIRED", 422)
        # 독립 조회의 추적 ID는 하위 에이전트 계약에만 사용하고 대화·선택 상태는 변경하지 않는다.
        call = AgentCall(request_id=uuid4(), conversation_id=uuid4(), condition_version=0,
                         agent=Agent.POLICY, intent=Intent.POLICY, conditions=criteria, property=home,
                         user_request=user_request, policy_topic=policy_topic, topic_required=topic_required, excluded_topics=excluded_topics or [])
        reply = await self.agents.execute(call)
        if inputs(await self._context(principal)) != (home, criteria, consent):
            raise CoordinationError("SELECTED_HOME_CHANGED", 409)
        if reply.status not in ("ok", "empty"):
            raise CoordinationError("POLICY_INPUT_REQUIRED", 422)
        return SavedHomePolicies(selected_property=home, policies=reply.data.get("policies", []))

    def _receipt_context(self, context):
        return fingerprint({"snapshot": context.model_dump(mode="json"),
                            "adapters": {agent.value: self.agents.version(agent) for agent in Agent}})

    def _property_cache_valid(self, region, data):
        validator = getattr(self.agents, "validate_cached_property", None)
        # 지역 검증기가 없으면 과거 매물 결과를 신뢰할 수 없으므로 재사용하지 않는다.
        if validator is None:
            return False
        try:
            validator(region, data)
            return True
        except Exception:
            return False

    def _cache_current(self, cached):
        age = time.time() - cached.created_at
        # 캐시가 미래 시각이거나 5분이 지났거나 호출기 버전이 다르면 재사용하지 않는다.
        if not (0 <= age < 300 and cached.adapter_versions == self._adapter_versions(cached.agent)):
            return False
        # 이전 버전에서 저장된 정책도 현재의 중복 ID 등 모델 규칙을 통과해야 한다.
        if cached.agent == Agent.POLICY:
            try:
                PolicyResult.model_validate(cached.data)
            except (ValidationError, ValueError, TypeError):
                return False
        return True

    def _previous_receipt_valid(self, state, data, cache_keys):
        results = data.get("results")
        # 이전 결과의 구조를 확인해 예상하지 못한 저장 데이터가 통과하지 않게 한다.
        if not isinstance(results, list):
            return False
        # 결과와 연결할 캐시가 모두 없는 정상 빈 응답은 유효하다.
        if not results and cache_keys is None:
            return True
        # 이전 결과와 연결된 캐시 키의 형식·개수·중복을 확인한다.
        if (not isinstance(cache_keys, list) or len(cache_keys) != len(results)
                or any(not isinstance(key, str) for key in cache_keys) or len(set(cache_keys)) != len(cache_keys)):
            return False
        for key, result in zip(cache_keys, results):
            item = state.result_cache.get(key)
            # 저장된 각 결과가 실제 캐시 및 현재 검증 규칙과 일치해야 재응답한다.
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
        # 같은 요청 ID의 기존 응답도 현재 권한과 맥락을 다시 검사한 후에만 반환한다.
        if isinstance(claimed, SavedReply):
            state = await asyncio.to_thread(self.store.read, principal.owner, conversation)
            context = await self._context(principal)
            self._sync(state, context)
            reply = claimed.reply
            if turn.journey is not None:
                # 재전송에도 새 검색이나 분석을 시작하지 않고, 동일 사용자·리비전·유효기간을 재검사한다.
                if (reply.revision == state.revision and claimed.context_fingerprint == self._receipt_context(context)
                        and claimed.started is not None and 0 <= time.time() - claimed.started < 300
                        and (reply.status not in ("ok", "empty") or self._offers_current(state, context))):
                    return reply
                return self._reply(state, turn, reply.intent, "stale", "지역과 매물을 다시 확인해 주세요.")
            property_replay = reply.intent == Intent.PROPERTY_SEARCH and reply.status == "ok"
            cached_property = state.result_cache.get(Agent.PROPERTY.value) if property_replay else None
            property_valid = (not property_replay or (cached_property is not None
                and cached_property.agent == Agent.PROPERTY and cached_property.data == reply.data
                and self._cache_current(cached_property)
                and self._property_cache_valid(state.conditions.region, cached_property.data)))
            # 정책 성공 재응답은 원본 캐시와 결과가 같고, 원본 생성 시각부터
            # 유효해야 한다. 나중에 캐시를 다시 조회한 시각으로 기한을 늘리지 않는다.
            policy_replay = reply.intent == Intent.POLICY and reply.status == "ok"
            cached_policy = state.result_cache.get(Agent.POLICY.value) if policy_replay else None
            policy_valid = (not policy_replay or (cached_policy is not None
                and cached_policy.agent == Agent.POLICY and cached_policy.data == reply.data
                and self._cache_current(cached_policy)))
            previous_valid = (reply.intent != Intent.PREVIOUS or self._previous_receipt_valid(state, reply.data, claimed.cache_keys))
            # 정책 검색 결과 없음도 정책 자료가 바뀔 수 있으므로 무기한 재응답하지 않는다.
            empty_replay = reply.status == "empty" and reply.intent in (Intent.PROPERTY_SEARCH, Intent.POLICY, Intent.PREVIOUS)
            valid_start = isinstance(claimed.started, (int, float)) and not isinstance(claimed.started, bool)
            empty_valid = (not empty_replay or (valid_start and 0 <= time.time() - claimed.started < 300))
            # 사용자 맥락·대화 버전·각 결과의 유효성이 모두 같을 때만 이전 응답을 반환한다.
            if (claimed.context_fingerprint and claimed.context_fingerprint == self._receipt_context(context)
                    and reply.revision == state.revision and previous_valid and property_valid and policy_valid and empty_valid):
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
                if turn.journey is None:
                    result = await self._execute(state, context, turn)
                else:
                    result = await self._journey_turn(state, context, turn)
                # 처리 중 매물, 문서 또는 관련 조건이 바뀌었다면 늦게 도착한 결과를 거부한다.
                latest = await self.gateway.snapshot(principal)
                # 처리 도중 선택 매물이나 조건이 바뀌면 오래된 계산 결과를 공개하지 않는다.
                if turn.journey is not None:
                    # 화면이 방금 고른 매물을 Spring 여정에 저장하는 동안에도 분석할 수 있다.
                    # 검색은 온보딩 입력, 정책은 그 입력과 동의·자격 조건의 변경을 확인한다.
                    changed = self._journey_inputs(context, turn) != self._journey_inputs(latest, turn)
                else:
                    changed = fingerprint(context) != fingerprint(latest)
                if changed:
                    if turn.journey is not None:
                        state.journey_offers = None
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
        # 이전 결과 응답이 현재 캐시와 일치하면 각각의 키를 재검증용으로 저장한다.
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
        # 동의가 철회되면 저장 상태와 새 맥락에서 소득 관련 값을 제거한다.
        if not context.income_consent:
            spring["income_won"] = None
            spring["income_basis"] = None
        previous = state.spring_conditions.model_dump(mode="json")
        updates = {key: value for key, value in spring.items() if value != previous[key]}
        merged = state.conditions.model_dump(mode="json") | updates
        # 동의가 철회되면 저장 상태와 새 맥락에서 소득 관련 값을 제거한다.
        if not context.income_consent:
            merged["income_won"] = None
            merged["income_basis"] = None
        changed = {key for key, value in merged.items() if value != state.conditions.model_dump(mode="json")[key]}
        # 실제로 바뀐 조건이 있을 때만 조건 버전을 올리고 관련 캐시를 지운다.
        if changed:
            state.conditions = Conditions.model_validate(merged)
            state.condition_version += 1
            state.pending_conditions = None
            for key in list(state.result_cache):
                # 바뀐 조건에 의존하는 결과만 무효화해 무관한 결과는 유지한다.
                if DEPENDENCIES[state.result_cache[key].agent] & changed:
                    del state.result_cache[key]
        # 자료 변경 시 해당 자료에 의존하는 결과만 무효화한다.
        selected = next((item for item in context.properties if item.id == context.selected_property_id), None)
        resources = fingerprint(selected)
        # 선택 매물이 바뀌면 그 매물에 의존하는 정책·문서 결과를 무효화한다.
        if state.context_fingerprint and state.context_fingerprint != resources:
            for key in list(state.result_cache):
                # 선택 매물이 바뀌면 그 매물을 사용하는 정책과 문서 결과를 제거한다.
                if state.result_cache[key].agent in {Agent.POLICY, Agent.DOCUMENT, Agent.OCR}:
                    del state.result_cache[key]
        properties = fingerprint([item.model_dump(mode="json") for item in context.properties])
        documents = fingerprint([item.model_dump(mode="json") for item in context.documents])
        for key in list(state.result_cache):
            agent = state.result_cache[key].agent
            # 매물 목록 또는 문서 목록 변경 시 해당 자료에 의존하는 캐시만 지운다.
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
        # 다른 작업으로 바꾸면 이전 작업의 선택과 추가 입력 대기를 이어받지 않는다.
        if self._task_changed(state, turn, intent):
            self._clear_task(state)
        state.pending_intent = intent
        # 문서 작업은 현재 사용자가 가진 문서를 선택해야 진행할 수 있다.
        if intent == Intent.DOCUMENT:
            document_id = turn.document_id or state.pending_document_id
            # 선택한 문서가 사용자 맥락에 없으면 다른 사람의 자료를 사용할 수 없게 중단한다.
            if document_id and not any(item.id == document_id for item in context.documents):
                self._clear_task(state)
                state.pending_conditions = None
                raise CoordinationError("DOCUMENT_NOT_FOUND", 404)
            state.pending_document_id = document_id
        # 비교 요청의 선택 ID를 다음 대화 턴에서도 이어서 사용한다.
        if intent == Intent.COMPARE and turn.property_ids:
            state.pending_property_ids = list(turn.property_ids)
        state.pending_refresh = state.pending_refresh or turn.refresh
        # 재분석 요청이 들어오면 이전 성공 결과로 돌아가지 않도록 캐시를 비운다.
        if state.pending_refresh:
            # 호출이나 확인 대기 전에 새로고침 의도를 저장해 이전 성공 결과로 대체하지 않게 한다.
            state.result_cache.pop(ROUTES[intent].value, None)

    def _finish_agent_reply(self, state, reply):
        # 실패나 추가 입력으로 바뀌면 이전 성공 캐시를 현재 결과로 보여주지 않는다.
        if reply.status != "ok" and state.pending_intent in ROUTES:
            # 새로고침에 입력이 필요하거나 결과가 비면 이전 성공보다 현재 대기 작업을 우선한다.
            state.result_cache.pop(ROUTES[state.pending_intent].value, None)
        # 에이전트가 요구한 추가 항목을 저장해 사용자가 답한 뒤 작업을 재개한다.
        if reply.status == "needs_input":
            state.pending_missing_fields = list(reply.missing_fields)
        # 작업이 완료되거나 결과가 없으면 대기 상태를 정리한다.
        elif reply.status in ("ok", "empty"):
            self._clear_task(state)

    # 확인과 취소, 입력 부족, 에이전트 호출 순서에 따라 요청을 처리한다.
    async def _execute(self, state, context, turn):
        # 취소는 대기 중인 변경과 작업만 지우고 이미 확정된 조건은 유지한다.
        if turn.condition_decision == "cancel":
            state.pending_conditions = None
            self._clear_task(state)
            return self._reply(state, turn, Intent.CONDITIONS, "ok", "대기 중인 작업과 조건 변경을 취소했어요. 기존 조건은 유지할게요.")
        parsed = None
        # 변경 확인 전 다른 작업을 요청했는지 해석하여 예전 작업을 잘못 재개하지 않는다.
        if state.pending_conditions is not None and turn.condition_decision != "confirm":
            parsed = await self.interpreter.interpret(turn.message, state.conditions.model_copy(deep=True), income_consent=context.income_consent)
            from .models import Interpretation
            parsed = Interpretation.model_validate(parsed.model_dump(mode="json"))
            # 새 요청이 이전과 다른 작업이면 미확정 조건과 이전 작업 상태를 버린다.
            if parsed.intent in ROUTES and self._task_changed(state, turn, parsed.intent):
                state.pending_conditions = None
                self._clear_task(state)
        # 기존 조건과 충돌한 변경은 사용자의 확인을 받은 후에만 반영한다.
        if state.pending_conditions is not None:
            # 확인 대기 중 동의가 철회됐으면 소득 조건을 적용하지 않는다.
            if not context.income_consent and any(
                getattr(state.pending_conditions, field) is not None for field in ("income_won", "income_basis")
            ):
                state.pending_conditions = None
                self._clear_task(state)
                return self._reply(state, turn, Intent.CHANGE_CONDITIONS, "needs_input", "소득 정보 동의가 없어 대기 중인 조건 변경을 취소했어요. 동의 확인 후 다시 알려주세요.", missing_fields=["income_consent"])
            # 명시적인 확인이 없을 때는 변경안을 다시 보여 주며 대기한다.
            if turn.condition_decision != "confirm":
                return self._reply(state, turn, Intent.CHANGE_CONDITIONS, "needs_confirmation", "기존 조건을 바꿀지 확인해 주세요.", data={"proposed_conditions": state.pending_conditions.model_dump(mode="json", exclude_none=True)})
            interpretation_intent = state.pending_intent or Intent.CONDITIONS
            # 확인된 변경이 전문 작업과 연결돼 있으면 그 작업의 선택 상태를 준비한다.
            if interpretation_intent in ROUTES:
                self._prepare_task(state, context, turn, interpretation_intent)
            proposed = state.pending_conditions
            state.pending_conditions = None
            # 확인까지 기다리는 동안 날짜가 과거가 됐다면 다시 입력받는다.
            if proposed.move_date is not None and proposed.move_date < date.today():
                state.pending_missing_fields = ["move_date"]
                return self._reply(state, turn, interpretation_intent, "needs_input", "입주 희망일이 지났어요. 오늘 이후의 날짜로 다시 알려주세요.", missing_fields=["move_date"])
            self._apply(state, proposed)
        else:
            # 앞에서 해석한 결과가 없다면 현재 발화를 해석해 중복 호출을 피한다.
            if parsed is None:
                parsed = await self.interpreter.interpret(turn.message, state.conditions.model_copy(deep=True), income_consent=context.income_consent)
            # 주입된 해석기도 실제 LLM과 동일한 스키마 검증을 거친다.
            from .models import Interpretation
            parsed = Interpretation.model_validate(parsed.model_dump(mode="json"))
            interpretation_intent = parsed.intent
            # 근무지 선택 답변의 의도가 불명확해도 대기 중인 동네 추천으로 이어간다.
            if (turn.workplaceSelection is not None and state.pending_intent == Intent.NEIGHBORHOOD
                    and parsed.intent == Intent.UNCLEAR):
                interpretation_intent = Intent.NEIGHBORHOOD
            # 일반 대화나 지원하지 않는 요청은 추출된 조건으로 기존 값을 바꾸지 않는다.
            if parsed.intent in (Intent.UNSUPPORTED, Intent.CHAT, Intent.HELP, Intent.PREVIOUS, Intent.UNCLEAR):
                parsed.updates = Conditions()
            task_intent = parsed.intent if parsed.intent in ROUTES else state.pending_intent if parsed.intent in (Intent.CONDITIONS, Intent.CHANGE_CONDITIONS) else None
            # 실행하거나 재개할 전문 작업이 있으면 선택 대상과 대기 상태를 준비한다.
            if task_intent is not None:
                self._prepare_task(state, context, turn, task_intent)
            updates = parsed.updates.model_dump(mode="json", exclude_none=True)
            # 동의하지 않은 소득은 조건에 반영하거나 하위 에이전트에 보내지 않는다.
            if {"income_won", "income_basis"} & updates.keys() and not context.income_consent:
                return self._reply(state, turn, parsed.intent, "needs_input", "소득 정보를 사용하려면 먼저 서비스에서 정보 제공 동의를 확인해 주세요.", missing_fields=["income_consent"])
            # 새 입주일이 있는 경우에만 날짜가 유효한지 확인한다.
            if "move_date" in updates:
                # 과거 입주일은 이후 일정 계산에 사용할 수 없으므로 다시 묻는다.
                if date.fromisoformat(updates["move_date"]) < date.today():
                    state.pending_missing_fields = ["move_date"]
                    return self._reply(state, turn, parsed.intent, "needs_input", "입주 희망일을 오늘 이후의 날짜로 알려주세요.", missing_fields=["move_date"])
            current = state.conditions.model_dump(mode="json")
            conflicts = [key for key, value in updates.items() if current[key] is not None and current[key] != value]
            proposed = Conditions.model_validate(current | updates)
            # 이미 확정한 조건과 다른 값은 즉시 덮어쓰지 않고 변경 확인을 요청한다.
            if conflicts:
                state.pending_conditions = proposed
                state.pending_intent = parsed.intent if parsed.intent in ROUTES else state.pending_intent
                return self._reply(state, turn, parsed.intent, "needs_confirmation", "기존 조건과 다른 정보가 있어요. 변경할 내용을 확인해 주세요.", data={"changed_fields": conflicts, "proposed_conditions": updates})
            self._apply(state, proposed)
            # 추가 조건을 답했다면 기다리던 전문 작업으로 다시 돌아간다.
            if parsed.intent in (Intent.CONDITIONS, Intent.CHANGE_CONDITIONS) and state.pending_intent:
                interpretation_intent = state.pending_intent
        intent = interpretation_intent
        # 검증된 근무지 좌표가 포함된 동네 요청은 Spring 통근 추천 경로로 보낸다.
        if intent == Intent.NEIGHBORHOOD and turn.workplaceSelection is not None:
            return await self._recommend_commute(state, turn)
        # 이전 결과 보기에서도 유효기간과 매물 지역을 다시 검증한다.
        if intent == Intent.PREVIOUS:
            state.result_cache = {
                key: value for key, value in state.result_cache.items()
                if self._cache_current(value)
                and (value.agent != Agent.PROPERTY or self._property_cache_valid(state.conditions.region, value.data))
            }
            return self._reply(state, turn, intent, "ok" if state.result_cache else "empty", "현재 입력 기준으로 유효한 이전 결과입니다." if state.result_cache else "현재 조건에 맞는 이전 결과가 없어요.", data={"results": [item.data for item in state.result_cache.values()]})
        agent = ROUTES.get(intent)
        # 전문 에이전트가 필요 없는 일반 대화는 정해진 안내 메시지로 처리한다.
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
        # 동네와 매물 검색은 요청 유형에 필요한 최소 조건을 먼저 모은다.
        if agent in (Agent.NEIGHBORHOOD, Agent.PROPERTY):
            fields = ["deposit_won", "lease_type"]
            fields += ["workplace", "max_commute_minutes", "transport_mode"] if agent == Agent.NEIGHBORHOOD else ["region"]
            # 월세 계약에만 월세 예산을 추가 필수 조건으로 요구한다.
            if state.conditions.lease_type == "MONTHLY":
                fields.append("monthly_rent_won")
            missing += [key for key in fields if getattr(state.conditions, key) is None]
            # 근무지 이름만으로 좌표를 추측하지 않고 위치 선택을 요청한다.
            if agent == Agent.NEIGHBORHOOD and not context.workplace_coordinates_verified:
                missing.append("workplace_coordinates")
        related_property = selected if agent == Agent.POLICY else None
        # 정책은 선택 매물을 기준으로 하므로 매물이 없으면 호출하지 않는다.
        if agent == Agent.POLICY and selected is None:
            missing.append("selected_property")
        # 실거래 가격은 정책 사전 검토의 입력으로 쓸 수 있다. 계약 서류 검토는 별도로 검증한다.
        elif agent == Agent.POLICY and selected.source_kind == "SAMPLE":
            missing.append("selected_property_verified")
        # 선택 매물의 실제 지역이 확인되지 않으면 지역별 정책 판단을 보류한다.
        elif agent == Agent.POLICY and selected.region is None:
            missing.append("selected_property_region")
        property_ids = state.pending_property_ids if agent == Agent.COMPARE else []
        properties = [item for item in context.properties if item.id in property_ids]
        # 비교 대상이 두 개 미만이거나 사용자 맥락에 없는 ID가 있으면 추가 선택을 요청한다.
        if agent == Agent.COMPARE and (len(properties) < 2 or len(properties) != len(property_ids)):
            missing.append("property_ids")
        document = None
        # 문서 분석은 문서 접근 조건과 연결 매물을 확인한 뒤 실행한다.
        if agent == Agent.DOCUMENT:
            document_id = turn.document_id or state.pending_document_id
            state.pending_document_id = None
            document, related_property, required = document_inputs(context.documents, document_id, selected)
            state.pending_document_id = document.id if document else None
            missing.extend(required)
        else:
            state.pending_document_id = None
        # 필수 입력이 모이기 전에는 외부 에이전트를 호출하지 않고 필요한 항목을 반환한다.
        if missing:
            state.pending_intent = intent
            missing = list(dict.fromkeys(missing))
            return self._reply(state, turn, intent, "waiting" if any(key in missing for key in ("selected_property", "selected_property_region", "selected_property_verified", "document_id")) else "needs_input", " ".join(QUESTIONS.get(key, key) for key in missing[:3]), missing_fields=missing)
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
        # 입력과 버전이 같고 유효한 캐시만 재사용해 중복 호출을 줄인다.
        if (not state.pending_refresh and cached and cached.fingerprint == cache_key
                and (agent != Agent.PROPERTY or self._property_cache_valid(state.conditions.region, cached.data))
                and (agent != Agent.DOCUMENT or document.can_analyze()) and self._cache_current(cached)):
            self._clear_task(state)
            return self._reply(state, turn, intent, "ok", "같은 입력으로 확인한 결과를 다시 보여드릴게요.", data=cached.data)
        # 문서 분석은 문서 접근 조건과 연결 매물을 확인한 뒤 실행한다.
        if agent == Agent.DOCUMENT:
            # 백엔드 판독 결과 참조를 확보한 뒤에만 서류 분석 에이전트를 호출한다.
            ocr = call.model_copy(update={"agent": Agent.OCR, "conditions": Conditions()})
            ocr_reply = await self.agents.execute(ocr)
            # OCR이 완료되지 않으면 존재하지 않는 판독 결과로 문서 분석을 진행하지 않는다.
            if ocr_reply.status != "ok":
                self._finish_agent_reply(state, ocr_reply)
                return self._reply(state, turn, intent, ocr_reply.status, "서류 인식 결과가 준비되지 않았어요.",
                                   missing_fields=ocr_reply.missing_fields)
            # 심층 분석 권한이 없는 문서는 OCR 완료까지만 안내한다.
            if not document.can_analyze():
                self._clear_task(state)
                return self._reply(state, turn, intent, "ok", "문자 인식만 완료했어요. 서류함에서 연결 항목과 분류를 확인해 주세요.",
                                   data={"pages": ocr_reply.data["pages"]})
            call.ocr_artifact_id = ocr_reply.data["artifact_id"]
            reply = await analyze_document(self.agents, call)
        else:
            reply = await self.agents.execute(call)
        self._finish_agent_reply(state, reply)
        # 성공한 결과만 캐시에 저장해 오류나 추가 질문을 성공처럼 재사용하지 않는다.
        if reply.status == "ok":
            state.result_cache[key] = CachedResult(fingerprint=cache_key, agent=agent, data=reply.data, created_at=time.time(), adapter_versions=versions)
        status = {"ok": "ok", "empty": "empty", "needs_input": "needs_input"}[reply.status]
        message = {"ok": "확인된 구조화 결과입니다. 추가 확인 사항과 근거를 함께 살펴보세요.", "empty": "현재 입력에 맞는 결과가 없어요.", "needs_input": "분석에 필요한 추가 정보를 확인해 주세요."}[status]
        return self._reply(state, turn, intent, status, message, data=reply.data, missing_fields=reply.missing_fields)

    async def _recommend_commute(self, state, turn):
        mode = turn.transportMode or state.conditions.transport_mode
        minutes = turn.maxCommuteMinutes
        distance = turn.maxStraightLineDistanceMeters
        # 현재 요청에 통근 제한이 없으면 이전에 저장한 통근 시간을 사용한다.
        if minutes is None and distance is None:
            minutes = state.conditions.max_commute_minutes

        missing = []
        # 통근 수단이 없으면 지역 추천 전에 사용자에게 확인한다.
        if mode is None:
            missing.append("transport_mode")
        # 현재 요청에 통근 제한이 없으면 이전에 저장한 통근 시간을 사용한다.
        if minutes is None and distance is None:
            missing.append("max_commute_minutes")
        # 필수 입력이 모이기 전에는 외부 에이전트를 호출하지 않고 필요한 항목을 반환한다.
        if missing:
            state.pending_intent = Intent.NEIGHBORHOOD
            return self._reply(
                state, turn, Intent.NEIGHBORHOOD, "needs_input",
                " ".join(QUESTIONS[field] for field in missing), missing_fields=missing,
            )
        # 통근 추천 호출기가 없으면 임의 결과를 만들지 않고 연결 오류를 반환한다.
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

    @staticmethod
    def _journey_inputs(context, turn):
        preparation = prepare_first_stage(context)
        if turn.journey.selected_id is None:
            return preparation
        fields = DEPENDENCIES[Agent.POLICY] - {"region"}
        return preparation, context.income_consent, context.conditions.model_dump(include=fields)

    def _offers_current(self, state, context):
        batch = state.journey_offers
        prepared = prepare_first_stage(context)
        if not prepared.candidates or batch is None or not self._cache_current(batch):
            return False
        candidate = prepared.candidates[0]
        region = " ".join(filter(None, (candidate.sido, candidate.sigungu)))
        return batch.fingerprint == fingerprint(("budget-filter-v1", prepared.model_dump(mode="json"))) and self._property_cache_valid(state.journey_offer_region or region, batch.data)

    @staticmethod
    def _within_housing_budget(home, criteria):
        for field in ("deposit_won", "monthly_rent_won"):
            limit = getattr(criteria, field)
            price = home.get(field)
            if limit is not None and (price is None or price > limit):
                return False
        return True

    async def _journey_turn(self, state, context, turn):
        preparation = prepare_first_stage(context)
        selected_id = turn.journey.selected_id
        if selected_id is None:
            state.journey_offers = None
        if not preparation.candidates:
            return self._reply(state, turn, Intent.PROPERTY_SEARCH, "needs_input",
                               "기본정보에서 근무 지역을 입력해 주세요.", missing_fields=["work_region"])
        broad = preparation.candidates[0]
        region = " ".join(filter(None, (broad.sido, broad.sigungu)))
        if selected_id is None:
            housing = preparation.housing_conditions
            rooms = {"원룸": "ONE_ROOM", "1.5룸": "ONE_AND_HALF_ROOM", "투룸": "TWO_ROOM"}
            criteria = Conditions(region=region, lease_type=housing.lease_type, deposit_won=housing.deposit_won,
                                  monthly_rent_won=housing.monthly_rent_won,
                                  room_type=rooms[housing.room_types[0]] if len(housing.room_types) == 1 else None)
            search = turn.journey.search_criteria
            if search:
                region = search.region or region
                criteria.region = region
                if search.rent_manwon is not None:
                    criteria.lease_type = "MONTHLY"
                    criteria.monthly_rent_won = search.rent_manwon * 10000
                if search.deposit_manwon is not None:
                    criteria.deposit_won = search.deposit_manwon * 10000
            call = AgentCall(request_id=turn.request_id, conversation_id=state.id, condition_version=state.condition_version,
                             user_request=turn.journey.user_request, search_criteria=search,
                             agent=Agent.PROPERTY, intent=Intent.PROPERTY_SEARCH, conditions=criteria, preparation=preparation)
            reply = await self.agents.execute(call)
            if reply.status in ("ok", "empty"):
                data = reply.data if reply.status == "ok" else {"candidates": []}
                if not self._property_cache_valid(region, data):
                    raise CoordinationError("PROPERTY_REGION_UNVERIFIED", 502)
                candidates = []
                for candidate in data["candidates"]:
                    homes = [home for home in candidate["properties"] if self._within_housing_budget(home, criteria)]
                    if homes:
                        candidates.append({**candidate, "properties": homes})
                data = {**data, "candidates": candidates}
                reply.data = data
                reply.status = "ok" if candidates else "empty"
                state.journey_offer_region = region
                state.journey_search_id = turn.request_id
                state.journey_offers = CachedResult(agent=Agent.PROPERTY, data=data, fingerprint=fingerprint(("budget-filter-v1", preparation.model_dump(mode="json"))),
                                                    adapter_versions=self._adapter_versions(Agent.PROPERTY), created_at=time.time())
            message = ("추가로 확인할 조건: " + ", ".join(reply.missing_fields)
                       if reply.status == "needs_input" else "근무 지역 기준 매물 검색 결과입니다.")
            return self._reply(state, turn, call.intent, reply.status, message,
                               data=reply.data, missing_fields=reply.missing_fields)
        if turn.journey.offer_request_id != state.journey_search_id or not self._offers_current(state, context):
            return self._reply(state, turn, Intent.POLICY, "stale", "기본정보나 매물 목록이 변경되었어요. 다시 검색해 주세요.")
        offers = Recommendation.model_validate(state.journey_offers.data)
        home = next((h for c in offers.candidates for h in c.properties if h.id == selected_id), None)
        if not home or home.source_kind == "SAMPLE":
            return self._reply(state, turn, Intent.POLICY, "waiting", QUESTIONS["selected_property_verified"],
                               missing_fields=["selected_property_verified"])
        criteria = Conditions.model_validate({k: getattr(state.conditions, k) for k in DEPENDENCIES[Agent.POLICY]})
        criteria.region = home.region
        call = AgentCall(request_id=turn.request_id, conversation_id=state.id, condition_version=state.condition_version,
                         agent=Agent.POLICY, intent=Intent.POLICY, conditions=criteria, property=home,
                         user_request=turn.journey.user_request, policy_topic=turn.journey.policy_topic, topic_required=turn.journey.topic_required, excluded_topics=turn.journey.excluded_topics)
        reply = await self.agents.execute(call)
        return self._reply(state, turn, call.intent, reply.status, "선택한 매물 기준 정책 분석 결과입니다.",
                           data={**reply.data, "selected_property": home.model_dump(mode="json")}, missing_fields=reply.missing_fields)

    def _adapter_versions(self, agent):
        dependencies = (agent, Agent.OCR) if agent == Agent.DOCUMENT else (agent,)
        return {dependency.value: self.agents.version(dependency) for dependency in dependencies}

    @staticmethod
    def _apply(state, conditions):
        changed = {key for key, value in conditions.model_dump().items() if value != getattr(state.conditions, key)}
        # 실제로 바뀐 조건이 있을 때만 조건 버전을 올리고 관련 캐시를 지운다.
        if changed:
            state.conditions = conditions
            state.condition_version += 1
            for key in list(state.result_cache):
                # 바뀐 조건에 의존하는 결과만 무효화해 무관한 결과는 유지한다.
                if DEPENDENCIES[state.result_cache[key].agent] & changed:
                    del state.result_cache[key]

    @staticmethod
    def _reply(state, turn, intent, status, message, **kwargs):
        return Reply(conversation_id=state.id, request_id=turn.request_id, revision=state.revision,
                     condition_version=state.condition_version, stage=state.stage, intent=intent,
                     status=status, message=message, **kwargs)
