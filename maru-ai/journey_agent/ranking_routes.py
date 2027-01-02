"""인증된 요청을 받아 마루 순위 그래프를 시작하거나 재개하는 HTTP 경로를 제공한다."""
import asyncio
import os
from contextvars import Context
from dataclasses import dataclass
from time import monotonic
from typing import Annotated, Literal
from uuid import UUID, uuid4

import httpx
from fastapi import APIRouter, Depends
from langgraph.types import Command
from pydantic import BaseModel, ConfigDict, Field, ValidationError

from app.orchestration.errors import CoordinationError
from app.graph.journey import Step
from app.orchestration.gateway import Principal, SpringGateway
from journey_agent.ranking_graph import build_ranking_graph

LABELS = {
    "CONVENIENCE_STORE": "편의점", "PARK": "공원·산책로", "GYM": "헬스장", "PC_BANG": "PC방",
    "STATION_ACCESS": "지하철역", "BUS_STOP": "버스정류장", "PHARMACY": "약국", "CLINIC": "병원·의원",
    "GROCERY_STORE": "마트", "HOUSEHOLD_GOODS_STORE": "생활용품점", "LAUNDROMAT": "빨래방",
    "LIBRARY": "도서관", "CULTURAL_FACILITY": "문화시설", "CAFE": "카페", "RESTAURANT": "음식점",
}
DEFAULT_MINUTES = {"CONVENIENCE_STORE": 5, "PHARMACY": 5, "LIBRARY": 15, "CULTURAL_FACILITY": 15}
REFERENCE_ONLY_CONTEXTS = {
    "CONVENIENCE_STORE_ON_COMMUTE", "PHARMACY_ON_COMMUTE", "PHARMACY_OPEN_WEEKENDS",
    "LONG_WEEKEND_WALK", "DOG_WALK",
}


class StartRanking(BaseModel):
    model_config = ConfigDict(extra="forbid")
    workflow_id: UUID | None = None
    request: dict


class AnswerRanking(BaseModel):
    model_config = ConfigDict(extra="forbid")
    answer: Annotated[int, Field(strict=True, ge=1, le=999)] | Literal["skip"]


@dataclass
class PendingRanking:
    owner: str
    graph: object
    question: dict
    expires_at: float
    workflow_id: UUID | None


def create_ranking_router(principal_dependency, *, gateway_factory=None, graph_factory=build_ranking_graph, supervisor=None):
    router = APIRouter(prefix="/internal/ai/v1/journey/ranking")
    pending: dict[UUID, PendingRanking] = {}

    def get_gateway():
        if gateway_factory:
            return gateway_factory()
        base = os.environ.get("MARU_SPRING_ORIGIN")
        if not base:
            raise CoordinationError("SERVICE_NOT_CONFIGURED", 503)
        return SpringGateway(base)

    def prune():
        for run_id in [key for key, value in pending.items() if monotonic() >= value.expires_at]:
            del pending[run_id]

    def response(run_id, result):
        pause = result.get("__interrupt__")
        if pause:
            return {"status": "question", "run_id": run_id, "question": pause[0].value}
        return {
            "status": "ready", "ranking": result["ranking"], "explanation": result["explanation"],
            "walk_limits": result["request"].get("maxWalkMinutes") or {},
        }

    async def execute(call):
        try:
            async with asyncio.timeout(95):
                return await call
        except TimeoutError:
            raise CoordinationError("SPRING_TIMEOUT", 504, True) from None
        except (ValidationError, ValueError, KeyError, TypeError):
            raise CoordinationError("AGENT_SCHEMA_INVALID", 502) from None

    async def run_ranking(who, workflow_id, graph, key, inputs):
        async def invoke():
            result = await execute(graph.ainvoke(inputs, {"configurable": {"thread_id": str(key)}}))
            return response(key, result)

        if supervisor is None:
            return await invoke()
        # 동네 그래프의 도보 질문과 총괄의 매물 선택 중단점은 별도의 체크포인트를 쓴다.
        return await supervisor.run(who.owner, workflow_id, Step(
            "ranking", lambda: asyncio.create_task(invoke(), context=Context()),
        ))

    @router.post("")
    async def start(body: StartRanking, who: Principal = Depends(principal_dependency)):
        if body.request.get("stage") != "FINAL":
            raise CoordinationError("SPRING_CONTEXT_INVALID", 400)
        gateway = get_gateway()
        await gateway.authorize(who)
        prune()
        if len(pending) >= 128:
            raise CoordinationError("SERVER_BUSY", 503, True)

        async def recommend(request):
            try:
                async with httpx.AsyncClient(timeout=httpx.Timeout(42, connect=3), trust_env=False) as client:
                    async with client.stream("POST", gateway.base_url + "/api/recommendations/neighborhoods",
                                             json=request) as upstream:
                        if upstream.status_code != 200:
                            raise CoordinationError("SPRING_UNAVAILABLE", 503, True)
                        raw = bytearray()
                        async for chunk in upstream.aiter_bytes():
                            if len(raw) + len(chunk) > 512 * 1024:
                                raise CoordinationError("CONTEXT_TOO_LARGE", 502)
                            raw.extend(chunk)
                import json
                return json.loads(raw)
            except httpx.TimeoutException:
                raise CoordinationError("SPRING_TIMEOUT", 504, True) from None
            except httpx.HTTPError:
                raise CoordinationError("SPRING_UNAVAILABLE", 503, True) from None

        key = uuid4()
        graph = graph_factory(recommend, api_key=os.environ.get("OPENAI_API_KEY", ""),
                              model=os.environ.get("MOAON_OPENAI_MODEL", "gpt-4.1-mini"))
        contexts = body.request.get("preferenceContexts") or {}
        preferences = body.request.get("preferences") or []
        options = [
            {"criterion": item, "label": LABELS[item], "default_minutes": DEFAULT_MINUTES.get(item, 10),
             "alternative_minutes": DEFAULT_MINUTES.get(item, 10) + 5}
            for item in dict.fromkeys((body.request.get("preferenceOrder") or []) + preferences)
            if item in LABELS and contexts.get(item) not in REFERENCE_ONLY_CONTEXTS
            and item not in (body.request.get("maxWalkMinutes") or {})
        ][:3]
        payload = await run_ranking(who, body.workflow_id, graph, key, {"request": body.request, "options": options})
        if payload["status"] == "question":
            if len(pending) >= 128:
                raise CoordinationError("SERVER_BUSY", 503, True)
            pending[key] = PendingRanking(who.owner, graph, payload["question"], monotonic() + 600, body.workflow_id)
        return payload

    @router.post("/{run_id}/answer")
    async def answer(run_id: UUID, body: AnswerRanking, who: Principal = Depends(principal_dependency)):
        await get_gateway().authorize(who)
        prune()
        run = pending.get(run_id)
        if run is None or run.owner != who.owner:
            raise CoordinationError("CONVERSATION_NOT_FOUND", 404)
        if body.answer != "skip" and body.answer not in run.question["choices"]:
            raise CoordinationError("SPRING_CONTEXT_INVALID", 400)
        del pending[run_id]
        return await run_ranking(who, run.workflow_id, run.graph, run_id, Command(resume=body.answer))

    return router
