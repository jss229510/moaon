import asyncio
import json
from dataclasses import dataclass
from typing import Awaitable, Callable

from pydantic import ValidationError

from .errors import CoordinationError
from .models import Agent, AgentCall, AgentReply, RESULT_MODELS


@dataclass(frozen=True)
class Adapter:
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
        adapter = self.adapters.get(call.agent)
        if adapter is None:
            raise CoordinationError("AGENT_UNAVAILABLE", 503)
        for attempt in range(2 if adapter.retry_safe else 1):
            try:
                async with asyncio.timeout(8):
                    raw = await adapter.call(call.model_copy(deep=True))
                # Dict conversion also revalidates a mutated Pydantic instance.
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
                retry = isinstance(error, TimeoutError) or error.retryable
                if retry and adapter.retry_safe and attempt == 0:
                    await asyncio.sleep(.05)
                    continue
                if isinstance(error, TimeoutError):
                    raise CoordinationError("AGENT_TIMEOUT", 504, adapter.retry_safe) from None
                raise
            except (ValidationError, ValueError, TypeError, KeyError):
                raise CoordinationError("AGENT_SCHEMA_INVALID", 502) from None
            except Exception:
                raise CoordinationError("AGENT_FAILED", 502) from None
        raise CoordinationError("RETRY_LIMIT", 502)
