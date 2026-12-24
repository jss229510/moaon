import asyncio
import json
from dataclasses import dataclass
from typing import Awaitable, Callable

from pydantic import ValidationError

from .errors import CoordinationError
from .models import Agent, AgentCall, AgentReply, RESULT_MODELS


@dataclass(frozen=True)
class Adapter:
    # 실제 호출 함수와 테스트 전용 여부·재시도 가능 여부·버전을 함께 보관한다.
    call: Callable[[AgentCall], Awaitable[AgentReply]]
    test_only: bool = False
    retry_safe: bool = False
    version: str = "v1"


class AgentRegistry:
    def __init__(self, adapters: dict[Agent, Adapter] | None = None, *, testing=False):
        self.adapters = dict(adapters or {})
        self.testing = testing
        if not testing and any(adapter.test_only for adapter in self.adapters.values()):
            raise ValueError("Test agents are not allowed outside tests")

    def version(self, agent):
        adapter = self.adapters.get(agent)
        return adapter.version if adapter else "unavailable"

    async def execute(self, call: AgentCall) -> AgentReply:
        if call.agent == Agent.DOCUMENT and (not call.document or not call.document.can_analyze()):
            raise CoordinationError("DOCUMENT_NOT_FOUND", 404)
        # 등록된 어댑터만 호출하고 응답의 크기와 요청 문맥을 다시 검증한다.
        adapter = self.adapters.get(call.agent)
        if adapter is None:
            raise CoordinationError("AGENT_UNAVAILABLE", 503)
        if call.agent == Agent.PROPERTY and not self.testing:
            from .property_integration import PropertyRegistry
            if not isinstance(self, PropertyRegistry):
                raise CoordinationError("PROPERTY_REGION_UNVERIFIED", 502)
        for attempt in range(2 if adapter.retry_safe else 1):
            try:
                async with asyncio.timeout(8):
                    raw = await adapter.call(call.model_copy(deep=True))
                # 변경된 모델 객체도 딕셔너리로 변환한 뒤 다시 검증한다.
                payload = raw.model_dump(mode="json") if isinstance(raw, AgentReply) else raw
                if len(json.dumps(payload, ensure_ascii=False).encode()) > 64 * 1024:
                    raise CoordinationError("AGENT_RESPONSE_TOO_LARGE", 502)
                reply = AgentReply.model_validate(payload)
                if reply.source_kind == "mock" and not self.testing:
                    raise CoordinationError("MOCK_RESULT_REJECTED", 502)
                if (reply.request_id, reply.conversation_id, reply.condition_version, reply.agent, reply.property_id, reply.document_id) != (
                    call.request_id, call.conversation_id, call.condition_version, call.agent,
                    call.property.id if call.property else None, call.document.id if call.document else None,
                ):
                    raise CoordinationError("AGENT_CONTEXT_MISMATCH", 502)
                if reply.status == "ok":
                    validated = RESULT_MODELS[call.agent].model_validate(reply.data)
                    reply.data = validated.model_dump(mode="json")
                    if call.agent == Agent.COMPARE:
                        expected = [home.id for home in call.properties]
                        returned = reply.data["property_ids"]
                        if (len(returned) != len(expected) or len(set(expected)) != len(expected)
                                or set(returned) != set(expected)):
                            raise CoordinationError("AGENT_RESOURCE_MISMATCH", 502)
                elif reply.data:
                    raise CoordinationError("AGENT_FAILURE_WITH_DATA", 502)
                if reply.status == "error":
                    raise CoordinationError("AGENT_FAILED", 502)
                return reply
            except (TimeoutError, CoordinationError) as error:
                # 재시도해도 안전하다고 등록된 일시 오류만 한 번 더 호출한다.
                retry = isinstance(error, TimeoutError) or error.retryable
                if retry and adapter.retry_safe and attempt == 0:
                    await asyncio.sleep(.05)
                    continue
                if isinstance(error, TimeoutError):
                    raise CoordinationError("AGENT_TIMEOUT", 504, adapter.retry_safe) from None
                if error.retryable and not adapter.retry_safe:
                    raise CoordinationError(error.code, error.status, False) from None
                raise
            except (ValidationError, ValueError, TypeError, KeyError):
                raise CoordinationError("AGENT_SCHEMA_INVALID", 502) from None
            except Exception:
                raise CoordinationError("AGENT_FAILED", 502) from None
        raise CoordinationError("RETRY_LIMIT", 502)
