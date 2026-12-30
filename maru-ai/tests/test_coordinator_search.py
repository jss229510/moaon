"""실제 총괄과 정책 어댑터를 거치되 네트워크와 계정은 테스트 안에서 대체한다."""
import asyncio
import threading
from contextlib import nullcontext
from uuid import uuid4

import httpx
import pytest
from fastapi.testclient import TestClient

from app.main import create_app
from app.orchestration.agents import AgentRegistry
from app.orchestration.models import Agent, AgentCall, Conditions, Intent, Property
from policy_agent import coordinator_search as bridge, selected_home, unified_policy_search as unified
from policy_agent.service import policy_adapter


KEY = "youth-20261021005400214208"
ROW = dict(id=KEY, title="청년 월세 지원", source="youth", region="서울", status="상시",
           originalUrl="https://youth.seoul.go.kr/", updatedAt="2025-10-10")
HOME = Property(id="h1", title="테스트 집", region="서울 종로구", lease_type="MONTHLY",
                source_kind="RENTAL_TRANSACTION", deposit_won=10000000, monthly_rent_won=500000)
HEADERS = {"Authorization": "Bearer " + "t"*32, "X-Authenticated-User": "alice",
           "X-User-Authorization": "Bearer user-test"}


@pytest.fixture(autouse=True)
def catalog(monkeypatch):
    regions = {"11110": ("서울", "종로구"), "11140": ("서울", "중구")}
    codes = {KEY: ["11110"], "youth-2": ["11140"], "youth-3": ["11110"]}
    monkeypatch.setattr(selected_home, "catalog", lambda: (regions, codes))


def call():
    return AgentCall(request_id=uuid4(), conversation_id=uuid4(), condition_version=3,
                     agent=Agent.POLICY, intent=Intent.POLICY, property=HOME,
                     conditions=Conditions(age_years=26, lease_type="JEONSE"))


def registry(mode="unified", password=None, rows=None):
    def library(req):
        assert req.url.path == "/api/housing-policies/library" and "authorization" not in req.headers
        return httpx.Response(200, json={"items": [ROW] if rows is None else rows})
    adapter = policy_adapter("http://localhost:8080", mode=mode, es_password=password,
                             transport=httpx.MockTransport(library))
    return AgentRegistry({Agent.POLICY: adapter})


def test_saved_and_chat_use_same_unified_policy_without_prompts(monkeypatch, tmp_path):
    monkeypatch.setenv("MARU_POLICY_ENABLED", "1")
    monkeypatch.setenv("MARU_POLICY_MODE", "unified")
    monkeypatch.setenv("MARU_SPRING_ORIGIN", "http://localhost:8080")
    monkeypatch.setenv("MARU_STATE_DB", str(tmp_path / "state.db"))
    monkeypatch.delenv("OPENAI_API_KEY", raising=False)
    monkeypatch.setattr(unified, "getpass", lambda *_: pytest.fail("대화형 인증 요청"))
    monkeypatch.setattr(unified, "create_client", lambda *_: pytest.fail("기본 연동에서 ES 호출"))
    home = dict(id="h1", title="집", address="서울 종로구 청운동 123", rent=50, deposit=1000,
                lease="월세", sourceKind="RENTAL_TRANSACTION")
    journey = {"area": {"city": "서울", "name": "중구"},
               "regions": {"서울 중구": {"selectedId": "h1", "homes": [home]}}}
    library = [ROW, dict(ROW, id="youth-2", title="다른 구 월세 지원"),
               dict(ROW, id="youth-3", title="전세대출")]
    routes = {"/api/users/me": {"userId": "alice"}, "/api/my/state/conditions": {"dealType": "전세"},
              "/api/my/state/journey": journey, "/api/my/contract-files": [],
              "/api/housing-policies/library": {"items": library}}

    def handler(req):
        if req.url.path == "/api/housing-policies/library":
            assert "authorization" not in req.headers
        else:
            assert req.headers["authorization"] == "Bearer user-test"
        return httpx.Response(200, json=routes[req.url.path])

    client = httpx.AsyncClient
    monkeypatch.setattr(httpx, "AsyncClient", lambda **kw: client(**(kw | {"transport": httpx.MockTransport(handler)})))
    with TestClient(create_app(service_token="t"*32), headers=HEADERS) as http:
        base = "/internal/ai/v1"
        saved = http.post(base + "/policies/selected-home", json={"selected_id": "h1"})
        assert saved.status_code == 200, saved.text
        assert saved.json()["selected_property"]["lease_type"] == "MONTHLY"
        assert saved.json()["selected_property"]["region"] == "서울 종로구"
        cid = http.post(base + "/conversations").json()["conversation_id"]
        chat = http.post(f"{base}/conversations/{cid}/turns", json={
            "request_id": str(uuid4()), "expected_revision": 0, "message": "이 집 정책 분석"})
        assert chat.status_code == 200 and chat.json()["status"] == "ok"
        assert chat.json()["data"]["policies"] == saved.json()["policies"]
        policy, = saved.json()["policies"]
        assert policy["id"] == KEY and policy["eligibility"] == "needs_check"
        assert policy["monthly_support_won"] is None and policy["evidence"]
        assert all(s not in saved.text + chat.text for s in ("user-test", "청운동", "123번지"))
        assert http.post(base + "/policies/selected-home", json={"selected_id": "other"}).status_code == 409
        home["sourceKind"] = "SAMPLE"
        assert http.post(base + "/policies/selected-home", json={"selected_id": "h1"}).status_code == 422


@pytest.mark.parametrize("mode", ["search", "qwen"])
def test_retrieval_reorders_existing_candidates_and_keeps_evidence(monkeypatch, mode):
    monkeypatch.setattr(unified, "create_client", lambda password: nullcontext(object()))
    def answer(client, query, **kw):
        assert kw["preview"] == (mode == "search") and "월세" in query
        assert "종로구" not in query and "10000000" not in query
        return {"as_of": "2026-12-30", "notice": "", "items": [{
            "policy_id": kw["policy_id"], "selected": [1], "status": "기재된 신청 기간 내",
            "evidence": [{"id": 1, "field": "plcySprtCn", "quote": "월세 지원 원문"}],
            "guide": "" if kw["preview"] else "월세 기준을 확인하세요."}]}
    monkeypatch.setattr(unified.youth, "answer", answer)
    first = dict(ROW, id="youth-3", title="다른 월세 지원", updatedAt="2025-10-11")
    service = registry(mode, "test", [first, ROW])
    reply = asyncio.run(service.execute(call()))
    p, other = reply.data["policies"]
    assert p["id"] == KEY and other["id"] == "youth-3"
    assert "온통청년 원문 · 월세 지원 원문" in p["checks"]
    assert any("안내 초안" in c for c in p["checks"]) == (mode == "qwen")
    assert p["eligibility"] == "needs_check" and p["monthly_support_won"] is None


def test_lh_routes_using_known_age(monkeypatch):
    monkeypatch.setattr(unified, "create_client", lambda _: nullcontext(object()))
    def route(result, facts, group, **kwargs):
        assert facts.age == 26 and group == "youth" and not kwargs["qwen"]
        return [dict(id="lh-123", pan_id="123", retrieval="matched",
                     sources=[{"page": 6, "matches": [{"label": "청년 연령"}]}])]
    monkeypatch.setattr(unified.profile_router, "route", route)
    row = dict(ROW, id="lh-123", title="행복주택 모집", source="lh", originalUrl="https://apply.lh.or.kr/")
    reply = asyncio.run(registry("search", "test", [row]).execute(call()))
    assert any("6쪽" in text for text in reply.data["policies"][0]["checks"])


def test_empty_and_missing_password_do_not_call_search(monkeypatch):
    monkeypatch.setattr(unified, "create_client", lambda *_: pytest.fail("검색 호출"))
    empty = asyncio.run(registry("search", "test", []).execute(call()))
    assert empty.status == "empty" and not empty.data
    reply = asyncio.run(registry("qwen").execute(call()))
    assert bridge.UNAVAILABLE in reply.data["policies"][0]["checks"]


def test_one_check_left_prefers_verified_text_without_cutting_or_leaking_identifiers():
    policy = asyncio.run(registry().execute(call())).data["policies"][0]
    policy["checks"] = [f"기존 조건 {i}" for i in range(9)]
    detail = dict(selected=[0, 4, 1, 2], guide="안내문", evidence=[
        dict(id=1, quote="가" * 130), dict(id=2, quote="연락처 010-0000-0000"), dict(id=3, quote="잘못된 인용")])
    entry = dict(policy=policy, retrieval="matched", rank_reason="조회 순서", detail=detail)
    result, = bridge.policies({"items": [entry]})
    assert result.checks == [*policy["checks"], "온통청년 원문 · 연락처 [전화번호 숨김]"]


def test_missing_es_certificate_is_not_a_failed_recommendation(monkeypatch):
    def missing(_):
        raise FileNotFoundError("test.crt")
    monkeypatch.setattr(unified, "create_client", missing)
    reply = asyncio.run(registry("search", "test").execute(call()))
    assert reply.status == "ok"
    assert bridge.UNAVAILABLE in reply.data["policies"][0]["checks"]


def test_slow_search_returns_base_without_waiting_or_overloading(monkeypatch):
    running = threading.Event()
    release = threading.Event()
    def blocked(*args):
        running.set()
        release.wait(3)
        raise TimeoutError
    monkeypatch.setattr(bridge.UnifiedSearch, "retrieve", blocked)
    monkeypatch.setattr(bridge, "REQUEST_SECONDS", 0.2)
    async def run():
        service = registry("search", "test")
        try:
            reply = await asyncio.wait_for(service.execute(call()), 1)
            assert running.is_set() and bridge.UNAVAILABLE in reply.data["policies"][0]["checks"]
        finally:
            release.set()
    asyncio.run(run())
