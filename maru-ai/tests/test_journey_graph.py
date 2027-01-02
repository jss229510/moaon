"""실제 LangGraph와 FastAPI를 사용하고 외부 모델·Spring·정책 자료 호출만 대체한다."""
import asyncio
from types import SimpleNamespace
from unittest.mock import AsyncMock
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from langgraph.graph import START, END, StateGraph
from langgraph.checkpoint.memory import InMemorySaver
from langgraph.types import interrupt

from app import main
from app.graph.journey import JourneySupervisor, Step
from app.orchestration.agents import Adapter, AgentRegistry
from app.orchestration.errors import CoordinationError
from app.orchestration.models import Agent, AgentReply, Context, Property
from app.orchestration.service import Orchestrator
from journey_agent.ranking_routes import create_ranking_router


def home(id_, rent):
    return Property(id=id_, title="테스트", region="서울 금천구", source_kind="RENTAL_TRANSACTION",
                    deposit_won=5000000, monthly_rent_won=rent)


def listings(*homes):
    return {"listings": [{"id": h.id, "depositWon": h.deposit_won, "monthlyRentWon": h.monthly_rent_won}
                         for h in homes]}


def test_http_route_compare_switch_resume_and_reopen(monkeypatch, caplog):
    a, b = home("first", 570000), home("second", 420000)
    context = Context(properties=[a, b], selected_property_id=a.id)
    gateway = SimpleNamespace(snapshot=AsyncMock(side_effect=lambda _: context.model_copy(deep=True)))
    calls = []

    async def policy(call):
        calls.append(call)
        return AgentReply(request_id=call.request_id, conversation_id=call.conversation_id,
                          condition_version=0, agent=Agent.POLICY, property_id=call.property.id,
                          status="empty", source_kind="mock")

    registry = AgentRegistry({Agent.POLICY: Adapter(policy, test_only=True)}, testing=True)
    service = Orchestrator(None, gateway, None, registry)
    route = main.JourneyRoute(agent="homes", region="서울 금천구", rent_manwon=60, deposit_manwon=1000,
                              commute_mode=None, commute_minutes=None, workplace=None, document=None,
                              policy_topic=None, topic_required=False, excluded_topics=[])
    model = AsyncMock(return_value=route)
    search = AsyncMock(return_value=listings(a, b))
    monkeypatch.setenv("MARU_SPRING_ORIGIN", "http://localhost")
    monkeypatch.setenv("OPENAI_API_KEY", "test-only")
    monkeypatch.setattr(main.SpringGateway, "authorize", AsyncMock())
    monkeypatch.setattr(main.OpenAIInterpreter, "route_journey", model)
    monkeypatch.setattr(main, "direct_listings", search)
    headers = {"Authorization": "Bearer " + "t" * 32, "X-Authenticated-User": "member",
               "X-User-Authorization": "Bearer fake"}
    key = str(uuid4())
    path = "/internal/ai/v1"
    caplog.set_level("INFO", logger="uvicorn.error")
    with TestClient(main.create_app(service, service_token="t" * 32, testing=True)) as client:
        def send(endpoint, **data):
            return client.post(path + endpoint, headers=headers, json={"workflow_id": key, **data})

        assert send("/journey/route", message="금천구 집 찾기").json()["agent"] == "homes"
        assert send("/journey/listings", region=route.region, rent_manwon=60).json() == listings(a, b)
        assert not calls
        context.selected_property_id = b.id
        response = send("/policies/selected-home", selected_id=b.id, topic_required=True,
                        policy_topic="월세", excluded_topics=["대출"])
        assert response.status_code == 200, response.json()
        assert response.json()["selected_property"]["monthly_rent_won"] == 420000
        assert calls[0].property.id == b.id and calls[0].excluded_topics == ["대출"] and calls[0].topic_required
        events = [r.message for r in caplog.records if r.message.startswith("journey_graph")]
        assert len(events) == 3 and len({e.split()[1] for e in events}) == 1
        assert "waiting=search" in events[0] and "resumed=True waiting=selection" in events[1]
        assert "resumed=True waiting=None selection=offer" in events[2]
        assert send("/policies/selected-home", selected_id=b.id).status_code == 200
        assert send("/policies/selected-home", selected_id=a.id).status_code == 409
        assert len(calls) == 2
        assert send("/journey/listings", region="금천구", deposit_manwon=-1).status_code == 422
        model.assert_awaited_once()
        search.assert_awaited_once()


@pytest.mark.anyio
async def test_owner_isolation_and_price_mismatch():
    graph, key = JourneySupervisor(), uuid4()
    a = home("a", 420000)
    await graph.run("first", key, Step("listings", AsyncMock(return_value=listings(a))))
    a.monthly_rent_won += 10000
    changed = SimpleNamespace(selected_property=a)
    await graph.run("other", key, Step("policy", AsyncMock(return_value=changed), a.id))
    assert ("first", key) in graph.pending
    with pytest.raises(CoordinationError, match="SELECTED_HOME_CHANGED"):
        await graph.run("first", key, Step("policy", AsyncMock(return_value=changed), a.id))
    assert not graph.pending and not graph.saver.storage


@pytest.mark.anyio
async def test_new_search_empty_cancel_duplicate_and_cleanup():
    graph, key = JourneySupervisor(), uuid4()
    started = asyncio.Event()

    async def slow():
        started.set()
        await asyncio.Event().wait()

    job = asyncio.create_task(graph.run("user", key, Step("listings", slow)))
    await asyncio.wait_for(started.wait(), 2)
    with pytest.raises(CoordinationError, match="USER_BUSY"):
        await graph.run("user", key, Step("listings", slow))
    job.cancel()
    with pytest.raises(asyncio.CancelledError):
        await job
    assert not graph.pending and not graph.busy and not graph.saver.storage
    for result in [listings(home("a", 10000)), listings()]:
        await graph.run("user", key, Step("listings", AsyncMock(return_value=result)))
    assert not graph.pending and not graph.saver.storage


def test_ranking_question_resumes_specialist_and_supervisor_independently():
    supervisor = JourneySupervisor()
    owner = SimpleNamespace(owner="member")
    gateway = SimpleNamespace(authorize=AsyncMock())

    def build(*args, **kwargs):
        graph = StateGraph(dict)

        def ask(state):
            answer = interrupt({"choices": [5, 10]})
            return {"request": state["request"], "ranking": {"minutes": answer}, "explanation": "test"}

        graph.add_node("ask", ask)
        graph.add_edge(START, "ask")
        graph.add_edge("ask", END)
        return graph.compile(checkpointer=InMemorySaver())

    application = main.FastAPI()
    application.include_router(create_ranking_router(lambda: owner, gateway_factory=lambda: gateway,
                                                      graph_factory=build, supervisor=supervisor))
    path = "/internal/ai/v1/journey/ranking"
    key = uuid4()
    with TestClient(application) as client:
        question = client.post(path, json={"workflow_id": str(key), "request": {"stage": "FINAL"}}).json()
        assert question["status"] == "question"
        first = supervisor.pending[(owner.owner, key)]
        assert first.waiting == "answer"
        result = client.post(path + "/" + question["run_id"] + "/answer", json={"answer": 5}).json()
        assert result["ranking"]["minutes"] == 5
        last = supervisor.pending[(owner.owner, key)]
        assert last.thread == first.thread and last.waiting == "selection"
        supervisor.close()
