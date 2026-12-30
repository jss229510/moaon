"""실제 HTTP 대신 FastAPI 테스트 클라이언트, 사용자별 SQLite, 에이전트 대역을 사용한다."""
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from app.main import create_app
from app.orchestration.gateway import Principal
from app.orchestration.interpreter import RuleInterpreter
from app.orchestration.models import Agent, AgentReply, BroadRegion, Conditions, Context
from app.orchestration.policy_integration import register_policy_agent
from app.orchestration.property_integration import property_registry
from app.orchestration.service import Orchestrator
from app.orchestration.store import StateStore


@pytest.fixture
def flow(tmp_path):
    region = "경기도 광명시"
    context = Context(work_region=BroadRegion(sido="경기도", sigungu="광명시"),
                      conditions=Conditions(region="이전 검색 지역", deposit_won=15000000, monthly_rent_won=650000,
                                            lease_type="MONTHLY"), room_types=["원룸", "투룸"])
    calls = []
    offers = [dict(id=k, title=k, region=region+" 철산동", deposit_won=deposit, monthly_rent_won=rent)
              for k, deposit, rent in [("first", 16000000, 670000), ("picked", 12345678, 543210)]]

    class Gateway:
        async def authorize(self, principal):
            assert principal == Principal("owner", "Bearer test")
        async def snapshot(self, principal):
            return context.model_copy(deep=True)

    async def agent(call):
        calls.append(call)
        data = {"candidates": [{"region": region, "properties": offers}]} if call.agent == Agent.PROPERTY else {
            "policies": [{"id": "p", "title": "가상 정책", "eligibility": "needs_check", "checks": ["소득 확인"]}]}
        return AgentReply(request_id=call.request_id, conversation_id=call.conversation_id,
                          agent=call.agent, condition_version=call.condition_version, status="ok",
                          property_id=call.property.id if call.property else None, data=data, source_kind="mock")

    registry = property_registry(agent, version="test", testing=True, region_validator=lambda a,b: a == b or b.startswith(a+" "))
    registry = register_policy_agent(registry, agent, version="test")
    service = Orchestrator(StateStore(tmp_path/"journey.sqlite"), Gateway(), RuleInterpreter(), registry)
    client = TestClient(create_app(service, testing=True, service_token="t"*32))
    client.headers.update({"Authorization":"Bearer "+"t"*32, "X-User-Authorization":"Bearer test","X-Authenticated-User":"owner"})
    session = client.post("/internal/ai/v1/conversations").json()
    path = "/internal/ai/v1/conversations/" + session["conversation_id"] + "/turns"

    def send(selection=None, **extra):
        current = client.get(path.removesuffix("/turns")).json()
        return client.post(path, json={"expected_revision": current["revision"], "request_id":str(uuid4()),
            "message":"여정 선택", "journey":selection or {}, **extra})
    return send, calls, offers, context, service


@pytest.mark.parametrize("source", [None, "RENTAL_TRANSACTION"])
def test_bootstrap_search_select_analyze_after_store_reopen(flow, source):
    send, calls, offers, context, service = flow
    offers[1].update(source_kind=source, contract_date="2026-01-02" if source else None)
    found = send().json()
    assert found["status"] == "ok"
    assert calls[0].conditions.region == "경기도 광명시"
    assert calls[0].preparation.housing_conditions.room_types == ["원룸","투룸"]
    assert calls[0].conditions.monthly_rent_won == 650000
    service.store = StateStore(service.store.path)
    result = send({"selected_id":"picked","offer_request_id":found["request_id"]}).json()
    assert result["status"] == "ok" and result["data"]["policies"][0]["id"] == "p"
    assert [call.agent for call in calls] == [Agent.PROPERTY, Agent.POLICY]
    policy_home = calls[-1].property.model_dump(mode="json")
    for key in ("id", "region", "deposit_won", "monthly_rent_won", "source_kind", "contract_date"):
        assert policy_home[key] == result["data"]["selected_property"][key] == offers[1][key]


@pytest.mark.parametrize("case", ["unknown", "different_search", "new_region", "expense_changed", "injected_price", "sample"])
def test_invalid_choice_does_not_reach_policy(flow, case):
    send, calls, offers, context, _ = flow
    if case == "sample":
        offers[1]["source_kind"] = "SAMPLE"
    result = send().json()
    selection = {"selected_id":"picked", "offer_request_id":result["request_id"]}
    if case == "unknown": selection["selected_id"] = "missing"
    if case == "different_search": selection["offer_request_id"] = str(uuid4())
    if case == "new_region": context.work_region = BroadRegion(sido="부산광역시",sigungu="수영구")
    if case == "expense_changed": context.conditions.monthly_rent_won += 10000
    if case == "injected_price": selection["deposit_won"] = 1
    response = send(selection)
    if case == "injected_price":
        assert response.status_code == 422
    else:
        assert response.json()["status"] in ("stale", "waiting")
    assert [call.agent for call in calls] == [Agent.PROPERTY]

def test_new_search_with_same_id_does_not_substitute_a_new_price(flow):
    send, calls, offers, _, _ = flow
    old = send().json()["request_id"]
    offers[1]["monthly_rent_won"] += 10000
    new = send().json()["request_id"]
    assert send({"selected_id": "picked", "offer_request_id": old}).json()["status"] == "stale"
    assert len(calls) == 2
    accepted = send({"selected_id": "picked", "offer_request_id": new}).json()
    assert accepted["data"]["selected_property"]["monthly_rent_won"] == offers[1]["monthly_rent_won"]

def test_spring_saving_selected_area_during_policy_does_not_drop_the_offer(flow):
    send, _, _, context, service = flow
    found = send().json()
    original_snapshot = service.gateway.snapshot
    snapshots = 0
    async def updated_snapshot(principal):
        nonlocal snapshots
        snapshots += 1
        if snapshots == 3:
            context.conditions.region = "새로 저장한 여정 지역"
        return await original_snapshot(principal)
    service.gateway.snapshot = updated_snapshot
    result = send({"selected_id": "picked", "offer_request_id": found["request_id"]}).json()
    assert result["status"] == "ok" and result["data"]["selected_property"]["id"] == "picked"


def test_search_uses_requested_location_and_budget_even_after_restore(flow):
    send, calls, _, context, service = flow
    context.work_region = BroadRegion(sido="서울특별시", sigungu="강남구")
    criteria = {"region": "경기도 광명시", "rent_manwon": 60, "deposit_manwon": 1300,
                "commute_mode": "지하철", "commute_minutes": 30, "workplace": "시청역"}
    found = send({"search_criteria": criteria, "user_request": "광명시에서 월세 60 이하"}).json()
    assert found["status"] == "ok"
    assert [h["id"] for c in found["data"]["candidates"] for h in c["properties"]] == ["picked"]
    assert send({"selected_id":"first","offer_request_id":found["request_id"]}).json()["status"] == "waiting"
    assert calls[0].conditions.region == criteria["region"]
    assert calls[0].conditions.monthly_rent_won == 600000
    assert calls[0].conditions.deposit_won == 13000000
    assert calls[0].search_criteria.model_dump() == criteria
    service.store = StateStore(service.store.path)
    assert send({"selected_id": "picked", "offer_request_id": found["request_id"]}).json()["status"] == "ok"


def test_budget_exact_boundary_and_no_matches(flow):
    send, _, offers, _, _ = flow
    offers[0].update(deposit_won=10000000, monthly_rent_won=500000)
    offers[1].update(deposit_won=10000001, monthly_rent_won=500000)
    request = {"search_criteria": {"deposit_manwon": 1000, "rent_manwon": 50}}
    found = send(request).json()
    assert [h["id"] for c in found["data"]["candidates"] for h in c["properties"]] == ["first"]
    offers[0]["monthly_rent_won"] = None
    empty = send(request).json()
    assert empty["status"] == "empty" and empty["data"]["candidates"] == []
