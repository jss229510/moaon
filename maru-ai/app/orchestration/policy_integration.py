# 정책 에이전트가 준비되면 기존 등록부에 명시적으로 추가한다.
"""Explicit, transport-independent registration of a future policy agent.

No policy client is configured or contacted by this module.  The caller must
provide a client implementing the existing AgentCall/AgentReply contract.
"""
import inspect
from copy import copy
from typing import Awaitable, Callable

from .agents import Adapter, AgentRegistry
from .models import Agent, AgentCall, AgentReply


def register_policy_agent(
    registry: AgentRegistry,
    client: Callable[[AgentCall], Awaitable[AgentReply | dict]],
    *, version: str, retry_safe: bool = False,
) -> AgentRegistry:
    """Return a registry with policy added, preserving existing agent guards.

    Call at application construction, not while requests are being served.
    Retry is opt-in only when the future client's operation is idempotent.
    """
    # 기존 등록부를 받아야 1단계의 지역 검증 등 기존 보호 장치를 유지할 수 있다.
    if not isinstance(registry, AgentRegistry):
        raise ValueError("An existing agent registry is required")
    # 이미 등록된 정책 호출기를 실수로 교체하지 않도록 중복 등록을 막는다.
    if Agent.POLICY in registry.adapters:
        raise ValueError("A policy agent is already registered")
    # 총괄은 await로 호출하므로 동기 함수나 호출할 수 없는 값은 등록 시 거부한다.
    if not callable(client) or not (inspect.iscoroutinefunction(client) or inspect.iscoroutinefunction(getattr(client, "__call__", None))):
        raise ValueError("Policy adapter client must be async")
    # 어댑터 버전은 캐시 식별에 사용되므로 비어 있거나 지나치게 길면 안 된다.
    if not isinstance(version, str) or not version.strip() or len(version) > 128:
        raise ValueError("An explicit policy adapter version is required")
    # 문자열 등의 참/거짓 변환으로 의도치 않게 재시도가 켜지는 것을 막는다.
    if type(retry_safe) is not bool:
        raise ValueError("retry_safe must be a boolean")

    # 원본을 변경하지 않고 복사하되 기존 지역 검증이 든 하위 클래스는 보존한다.
    combined = copy(registry)
    combined.adapters = dict(registry.adapters)
    # 테스트 등록부의 호출기는 테스트 전용으로 표시하여 운영 주입을 차단한다.
    combined.adapters[Agent.POLICY] = Adapter(
        client, test_only=registry.testing, retry_safe=retry_safe, version=version.strip()
    )
    return combined
