# 1단계 에이전트 등록과 추천 매물의 지역 일치 검증을 담당한다.
"""Explicit registration boundary for a future first-stage property agent.

The transport and authentication are deliberately supplied by the integration
owner after the agent contract is agreed; this module performs no I/O itself.
"""
import inspect
from typing import Awaitable, Callable

from pydantic import ValidationError

from .agents import Adapter, AgentRegistry
from .errors import CoordinationError
from .models import Agent, AgentCall, AgentReply, Recommendation


class PropertyRegistry(AgentRegistry):
    def __init__(self, *args, region_validator=None, **kwargs):
        super().__init__(*args, **kwargs)
        self.region_validator = region_validator

    def version(self, agent):
        version = super().version(agent)
        return f"{version}:region-guard-v1" if agent == Agent.PROPERTY and agent in self.adapters else version

    async def execute(self, call: AgentCall) -> AgentReply:
        reply = await super().execute(call)
        # 매물 성공 응답에만 지역 검증을 적용하고 다른 에이전트 처리는 유지한다.
        if call.agent != Agent.PROPERTY or reply.status != "ok":
            return reply
        self.validate_cached_property(call.conditions.region, reply.data)
        return reply

    def validate_cached_property(self, requested_region, data):
        """Recheck untrusted results, including previously persisted results."""
        # 매물 에이전트 등록이 해제된 상태에서는 예전 결과도 신뢰하지 않는다.
        if Agent.PROPERTY not in self.adapters:
            raise CoordinationError("AGENT_UNAVAILABLE", 503)
        try:
            candidates = Recommendation.model_validate(data).model_dump(mode="json")["candidates"]
        except (ValidationError, TypeError, ValueError):
            raise CoordinationError("AGENT_SCHEMA_INVALID", 502) from None
        # 추천 후보가 없는 정상 결과에는 검증할 매물 지역이 없다.
        if not candidates:
            return
        ids = [home["id"] for candidate in candidates for home in candidate["properties"]]
        # 같은 매물 ID가 중복되면 선택이나 비교 대상이 혼동되어 거부한다.
        if len(ids) != len(set(ids)):
            raise CoordinationError("AGENT_RESOURCE_MISMATCH", 502)
        # 매물의 실제 지역이 누락되면 요청 지역과 일치하는지 확인할 수 없다.
        if any(home["region"] is None for candidate in candidates for home in candidate["properties"]):
            raise CoordinationError("AGENT_SCHEMA_INVALID", 502)
        # 검증기나 요청 지역이 없으면 지역 일치를 추측하지 않는다.
        if self.region_validator is None or not requested_region:
            raise CoordinationError("PROPERTY_REGION_UNVERIFIED", 502)
        for candidate in candidates:
            regions = [candidate["region"], *(home["region"] for home in candidate["properties"])]
            for region in regions:
                try:
                    valid = self.region_validator(requested_region, region)
                except Exception:
                    raise CoordinationError("PROPERTY_REGION_UNVERIFIED", 502) from None
                # 검증 함수가 명시적 참·거짓을 반환하지 않으면 안전하게 실패한다.
                if type(valid) is not bool:
                    raise CoordinationError("PROPERTY_REGION_UNVERIFIED", 502)
                # 후보 또는 매물 지역이 요청과 맞지 않으면 결과 전체를 거부한다.
                if not valid:
                    raise CoordinationError("AGENT_RESOURCE_MISMATCH", 502)


def property_registry(
    client: Callable[[AgentCall], Awaitable[AgentReply | dict]] | None = None,
    *, version: str | None = None, testing: bool = False, retry_safe: bool = False,
    region_validator: Callable[[str, str], bool] | None = None,
) -> AgentRegistry:
    """Create a property-only registry; absent configuration fails closed.

    retry_safe is opt-in only after the adapter's idempotency is established.
    AgentRegistry remains responsible for deadlines and response validation.
    """
    # 호출기를 지정하지 않았을 때는 가상의 에이전트를 자동 등록하지 않는다.
    if client is None:
        # 호출기가 없으면 그 호출기에 적용할 옵션만 따로 설정할 수 없다.
        if version is not None or retry_safe or region_validator is not None:
            raise ValueError("Property adapter options require an explicit client")
        return AgentRegistry(testing=testing)
    # 비동기 방식으로 호출할 수 없는 매물 에이전트는 등록하지 않는다.
    if not callable(client) or not (inspect.iscoroutinefunction(client) or inspect.iscoroutinefunction(getattr(client, "__call__", None))):
        raise ValueError("Property adapter client must be async")
    # 어댑터 버전이 없으면 캐시의 결과 출처와 변경 여부를 구분하기 어려워 거부한다.
    if not isinstance(version, str) or not version.strip() or len(version) > 128:
        raise ValueError("An explicit property adapter version is required")
    # 지역 검증기는 즉시 참·거짓을 반환하는 동기 함수여야 한다.
    if region_validator is not None and (not callable(region_validator) or inspect.iscoroutinefunction(region_validator)
                                         or inspect.iscoroutinefunction(getattr(region_validator, "__call__", None))):
        raise ValueError("Region validator must be a synchronous callable")
    return PropertyRegistry({Agent.PROPERTY: Adapter(client, test_only=testing, retry_safe=retry_safe, version=version.strip())},
                            testing=testing, region_validator=region_validator)
