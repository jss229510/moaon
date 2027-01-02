"""마루 정책 어댑터. 공개 자료만 조회하고 매물과 개인 조건은 로컬에서 비교한다."""

import json
import time

import httpx

from app.orchestration.agents import Adapter
from app.orchestration.errors import CoordinationError
from app.orchestration.gateway import origin
from app.orchestration.models import AgentCall, AgentReply, PolicyResult

from .matching import province, recommend


MAX_LIBRARY_BYTES = 16 * 1024 * 1024


async def read_library(url: str, transport: httpx.AsyncBaseTransport | None) -> list:
    try:
        async with httpx.AsyncClient(transport=transport, trust_env=False, follow_redirects=False,
                                     timeout=httpx.Timeout(6, connect=2)) as client:
            async with client.stream("GET", url) as response:
                response.raise_for_status()
                body = bytearray()
                async for chunk in response.aiter_bytes():
                    if len(body) + len(chunk) > MAX_LIBRARY_BYTES:
                        raise CoordinationError("CONTEXT_TOO_LARGE", 502)
                    body.extend(chunk)
        payload = json.loads(body)
    except httpx.TimeoutException:
        raise CoordinationError("SPRING_TIMEOUT", 504) from None
    except httpx.HTTPError:
        raise CoordinationError("SPRING_UNAVAILABLE", 502) from None
    except (ValueError, RecursionError):
        raise CoordinationError("SPRING_CONTEXT_INVALID", 502) from None

    if not isinstance(payload, dict) or not isinstance(payload.get("items"), list):
        raise CoordinationError("SPRING_CONTEXT_INVALID", 502)
    items = payload["items"]
    if items and not any(isinstance(row, dict) and "source" in row and "id" in row for row in items):
        raise CoordinationError("SPRING_CONTEXT_INVALID", 502)
    sources = payload.get("sources")
    if not items and sources and not any(isinstance(s, dict) and s.get("status") == "CONNECTED" for s in sources):
        raise CoordinationError("SPRING_UNAVAILABLE", 502)
    return items


def policy_adapter(spring: str, *, transport: httpx.AsyncBaseTransport | None = None,
                   source: str | None = None, mode: str = "basic", es_password: str | None = None) -> Adapter:
    url = origin(spring) + "/api/housing-policies/library"
    if mode not in {"basic", "unified", "search", "qwen"}:
        raise ValueError("지원하지 않는 MARU_POLICY_MODE")
    if mode != "basic":
        from .coordinator_search import UnifiedSearch
        search = UnifiedSearch(mode, es_password)

    async def run(call: AgentCall) -> AgentReply:
        started = time.monotonic()
        home = call.property
        context = dict(request_id=call.request_id, conversation_id=call.conversation_id,
                       condition_version=call.condition_version, agent=call.agent,
                       property_id=home.id if home else None, source_kind="real")
        if not home or not province(home.region):
            field = "selected_property_region" if home else "selected_property"
            return AgentReply(**context, status="needs_input", missing_fields=[field])
        if home.source_kind == "SAMPLE":
            return AgentReply(**context, status="needs_input", missing_fields=["selected_property_verified"])
        items = await read_library(url, transport)
        if source:
            items = [row for row in items if isinstance(row, dict) and row.get("source") == source]
        if mode == "basic":
            policies = recommend(items, home, call.conditions, topic=call.policy_topic, topic_required=call.topic_required, excluded_topics=call.excluded_topics)
        else:
            policies = await search.run(items, home, call.conditions, started, topic=call.policy_topic, topic_required=call.topic_required, excluded_topics=call.excluded_topics)
        if not policies:
            return AgentReply(**context, status="empty")
        result = PolicyResult(policies=policies)
        return AgentReply(**context, status="ok", data=result.model_dump(mode="json"))

    version = f"policy-v3-{mode}"
    return Adapter(run, version=f"{version}-{source}" if source else version)
