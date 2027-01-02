"""이사여정의 HTTP 요청 사이에서 화면 입력을 기다리는 총괄 그래프."""
import asyncio
import hashlib
import logging
from collections.abc import Awaitable, Callable
from dataclasses import dataclass, field
from typing import Any, Literal, TypedDict
from uuid import UUID, uuid4

from langgraph.checkpoint.memory import InMemorySaver
from langgraph.graph import END, START, StateGraph
from langgraph.runtime import Runtime
from langgraph.types import Command, interrupt

from app.orchestration.errors import CoordinationError

LOG = logging.getLogger("uvicorn.error")
Action = Literal["route", "listings", "ranking", "policy", "offer_search", "offer_policy"]


class JourneyState(TypedDict, total=False):
    action: Action
    destination: str
    # 개인 정보, 원문, 인증값, 매물 목록은 체크포인트에 보관하지 않는다.
    offers: dict[str, str]
    selection: str


@dataclass
class Step:
    # 매 요청에서 새로 받은 인증과 서비스 호출은 일시적인 runtime context 안에서만 사용한다.
    action: Action
    execute: Callable[[], Awaitable[Any]] = field(repr=False)
    selected_id: str | None = field(default=None, repr=False)
    pause: bool = False
    result: Any = field(default=None, repr=False)


def digest(value):
    return hashlib.sha256(str(value).encode()).hexdigest()


def build_journey_graph(saver):
    def supervisor(state: JourneyState, runtime: Runtime[Step]):
        return {"action": runtime.context.action}

    async def interpret(state: JourneyState, runtime: Runtime[Step]):
        step = runtime.context
        step.result = await step.execute()
        return {"destination": step.result.agent}

    def after_route(state: JourneyState, runtime: Runtime[Step]):
        if not runtime.context.pause:
            return END
        return {"homes": "wait_search", "policy": "wait_selection"}.get(state["destination"], END)

    async def listings(state: JourneyState, runtime: Runtime[Step]):
        step = runtime.context
        step.result = await step.execute()
        return {"offers": {
            digest(row["id"]): digest((row["depositWon"], row["monthlyRentWon"]))
            for row in step.result["listings"]
        }}

    def wait_search(state: JourneyState):
        interrupt("search")
        return {}

    def wait_selection(state: JourneyState):
        interrupt("selection")
        return {}

    def wait_answer(state: JourneyState):
        interrupt("answer")
        return {}

    def after_ranking(state: JourneyState, runtime: Runtime[Step]):
        return "wait_answer" if runtime.context.result["status"] == "question" else "wait_selection"

    def select_home(state: JourneyState, runtime: Runtime[Step]):
        # 비교 화면에는 이번 검색의 후보 외에 이전에 저장해 둔 집도 있다.
        key = digest(runtime.context.selected_id)
        return {"selection": "offer" if key in state.get("offers", {}) else "saved"}

    async def execute(state: JourneyState, runtime: Runtime[Step]):
        step = runtime.context
        step.result = await step.execute()
        return {}

    def verify_policy(state: JourneyState, runtime: Runtime[Step]):
        step = runtime.context
        home = step.result.selected_property
        if home.id != step.selected_id:
            raise CoordinationError("SELECTED_HOME_CHANGED", 409)
        if state["selection"] == "offer":
            expected = state["offers"][digest(home.id)]
            if expected != digest((home.deposit_won, home.monthly_rent_won)):
                raise CoordinationError("SELECTED_HOME_CHANGED", 409)
        return {}

    builder = StateGraph(JourneyState, context_schema=Step)
    builder.add_node("supervisor", supervisor)
    builder.add_node("route", interpret)
    builder.add_node("wait_search", wait_search)
    builder.add_node("listings", listings)
    builder.add_node("wait_selection", wait_selection)
    builder.add_node("select_home", select_home)
    builder.add_node("policy", execute)
    builder.add_node("verify_policy", verify_policy)
    builder.add_node("ranking", execute)
    builder.add_node("wait_answer", wait_answer)
    builder.add_node("offer_search", execute)
    builder.add_node("offer_policy", execute)
    builder.add_edge(START, "supervisor")
    builder.add_conditional_edges("supervisor", lambda s: s["action"], {
        "route": "route", "listings": "listings", "ranking": "ranking", "policy": "select_home",
        "offer_search": "offer_search", "offer_policy": "offer_policy",
    })
    builder.add_conditional_edges("route", after_route, ["wait_search", "wait_selection", END])
    builder.add_edge("wait_search", "supervisor")
    builder.add_edge("wait_selection", "supervisor")
    builder.add_conditional_edges("listings", lambda s: "wait_selection" if s["offers"] else END,
                                  ["wait_selection", END])
    builder.add_edge("select_home", "policy")
    builder.add_edge("policy", "verify_policy")
    builder.add_edge("verify_policy", END)
    builder.add_conditional_edges("ranking", after_ranking, ["wait_answer", "wait_selection"])
    builder.add_edge("wait_answer", "supervisor")
    # 기존 대화형 검색은 Orchestrator가 영수증과 후보를 SQLite에 보관한다.
    builder.add_edge("offer_search", END)
    builder.add_edge("offer_policy", END)
    return builder.compile(checkpointer=saver)


@dataclass
class Pending:
    thread: str
    waiting: str
    expiry: asyncio.TimerHandle


class JourneySupervisor:
    """회원과 여정별로 중단점을 격리한다. 만료된 경우 현재 인증과 저장 자료로 새로 시작한다."""

    def __init__(self):
        self.saver = InMemorySaver()
        self.graph = build_journey_graph(self.saver)
        self.pending: dict[tuple[str, UUID], Pending] = {}
        self.busy = set()

    def discard(self, key):
        item = self.pending.pop(key, None)
        if item:
            item.expiry.cancel()
            self.saver.delete_thread(item.thread)

    def close(self):
        for key in list(self.pending):
            self.discard(key)

    async def run(self, owner: str, workflow_id: UUID | None, step: Step):
        key = (owner, workflow_id or uuid4())
        if key in self.busy:
            raise CoordinationError("USER_BUSY", 409, True)
        self.busy.add(key)
        pending = self.pending.pop(key, None)
        if pending:
            pending.expiry.cancel()
        # 새 검색은 이전 검색 후보를 재사용하지 않는다. 정책 재조회도 항상 최신 자료를 읽는다.
        resume = bool(pending and (
            (pending.waiting == "search" and step.action in ("listings", "ranking"))
            or (pending.waiting == "answer" and step.action == "ranking")
            or (pending.waiting == "selection" and step.action == "policy")
        ))
        if pending and not resume:
            self.saver.delete_thread(pending.thread)
        thread = pending.thread if resume else uuid4().hex
        config = {"configurable": {"thread_id": thread}, "recursion_limit": 12}
        step.pause = workflow_id is not None
        try:
            result = await self.graph.ainvoke(
                Command(resume=step.action) if resume else {"action": step.action},
                config, context=step,
            )
            pauses = result.get("__interrupt__")
            waiting = pauses[0].value if pauses else None
            if step.pause and waiting:
                if len(self.pending) >= 128:
                    self.discard(next(iter(self.pending)))
                expiry = asyncio.get_running_loop().call_later(900, self.discard, key)
                self.pending[key] = Pending(thread, waiting, expiry)
            LOG.info("journey_graph run=%s action=%s resumed=%s waiting=%s selection=%s",
                     thread[:12], step.action, resume, waiting, result.get("selection"))
            return step.result
        finally:
            self.busy.discard(key)
            if key not in self.pending:
                self.saver.delete_thread(thread)
