import asyncio
from datetime import date, timedelta
from uuid import uuid4

import httpx
import pytest
from fastapi.testclient import TestClient

from app.main import create_app
from app.orchestration.agents import AgentRegistry
from app.orchestration.errors import CoordinationError
from app.orchestration.models import Agent, AgentCall, Conditions, Intent, Property
from policy_agent.matching import recommend, region_from_address
from policy_agent.service import policy_adapter


HOME = Property(id="h", title="집", region="서울특별시 노원구",
                deposit_won=10_000_000, monthly_rent_won=500_000)
USER = Conditions(region="경기", lease_type="MONTHLY", age_years=26, monthly_rent_won=900_000)
ROW = dict(id="youth-1", title="청년 월세 지원", region="서울", source="youth",
           originalUrl="https://youth.seoul.go.kr/", status="접수중", updatedAt="2024-02-03 12:00:00",
           eligibility="연령: 19~39세 (세부 기준은 원문 확인)\n중위소득 150% 이하\n"
                       "(거주기준)보증금 1,000만원 이하, 월세 60만원 이하")


@pytest.mark.parametrize("title,benefit,expected", [
    ("청년 월세 지원", "월 최대 20만원 범위 내 실 임차료 지원(최대 24개월)", (200000, 24, 0)),
    ("청년 월세 지원", "실제 납부하는 임대료를 월 최대 15만원까지 최장 12개월 간 지원", (150000, 12, 0)),
    ("청년 이사비 지원", "이사비 30만원 1회 지급", (0, None, 300000)),
    ("청년 월세 지원", "12개월간 최대 20만원 지원(생애 1회)", (None, None, None)),
    ("청년 월세 지원", "월 최대 20만원 범위 내 실 임차료 지원(최대 24개월) 단, 가구별 차등", (None, None, None)),
    ("청년 월세 대출", "월 최대 20만원 범위 내 실 임차료 지원(최대 24개월)", (None, None, None)),
])
def test_only_explicit_direct_cash_enters_home_simulation(title, benefit, expected):
    policy, = recommend([ROW | {"title": title, "benefit": benefit}], HOME, USER)
    assert (policy.monthly_support_won, policy.support_months, policy.one_time_support_won) == expected
    assert policy.eligibility == "needs_check" and policy.stacking == "unknown"
    if expected[0] is not None:
        assert policy.evidence and benefit in policy.checks[0]


def execute(handler, home=HOME):
    adapter = policy_adapter("http://localhost:8080", transport=httpx.MockTransport(handler))
    call = AgentCall(request_id=uuid4(), conversation_id=uuid4(), condition_version=2,
                     agent=Agent.POLICY, intent=Intent.POLICY, property=home, conditions=USER)
    return asyncio.run(AgentRegistry({Agent.POLICY: adapter}).execute(call))


def test_real_adapter_contract_and_home_costs_over_search_budget():
    requests = []

    def handler(request):
        requests.append(request)
        return httpx.Response(200, json={"items": [ROW, ROW | {"id": "other"}, ROW]})

    reply = execute(handler)
    assert reply.status == "ok" and reply.property_id == HOME.id
    policy, = reply.data["policies"]
    assert policy["eligibility"] == "needs_check" and policy["stacking"] == "unknown"
    assert policy["monthly_support_won"] is None
    assert policy["evidence"][0]["as_of"] == "2024-02-03"
    assert sum("범위에 들어요" in c for c in policy["checks"]) == 2
    assert any("가구원" in c for c in policy["checks"])
    request, = requests
    assert request.method == "GET" and str(request.url) == "http://localhost:8080/api/housing-policies/library"
    assert not request.content and "authorization" not in request.headers


@pytest.mark.parametrize("changes", [
    {"title": "창업 교육"}, {"region": "경기"}, {"region": "서울 강남구"},
    {"title": "전세대출"}, {"status": "마감"}, {"period": "20200101 ~ 20201231"},
    {"eligibility": "연령: 27~39세"}, {"originalUrl": "https://lh.or.kr.example.com"},
    {"originalUrl": "http://youth.seoul.go.kr"}, {"originalUrl": "https://user@www.lh.or.kr/"},
    {"updatedAt": "잘못된 날짜"}, {"updatedAt": (date.today() + timedelta(days=1)).isoformat()},
])
def test_exclusions(changes):
    assert recommend([ROW | changes], HOME, USER) == []


def test_ranking_limits_and_no_inference_from_loan_amounts():
    strict = ROW | {"eligibility": "(거주기준)월세 50만원 미만"}
    both = ROW | {"id": "other", "title": "전월세 상담", "region": "경기, 서울",
                  "eligibility": "대출 월세 30만원 이하"}
    results = recommend([strict, both], HOME, USER)
    assert [p.id for p in results] == ["other", ROW["id"]]
    assert any("벗어나요" in c for c in results[1].checks)
    assert all("30만원" not in c and "30,000" not in c for c in results[0].checks)
    assert recommend([both], HOME, Conditions(lease_type="JEONSE"))


def test_special_group_is_a_check_not_an_inferred_user_trait():
    row = ROW | {"title": "신혼부부 전세 지원", "id": "youth-20261021005400214208"}
    policy, = recommend([row], HOME, Conditions(lease_type="JEONSE"))
    assert any("신혼부부" in check for check in policy.checks)
    assert policy.eligibility == "needs_check"
    assert str(policy.evidence[1].url).endswith("plcyNo=20261021005400214208")


def test_required_rent_support_filters_and_preferred_rent_support_orders():
    housing = ROW | dict(id="housing", title="청년 매입임대주택 사업", benefit="월세 조건으로 주택 공급")
    facility = ROW | dict(id="facility", title="청년복합주거공간 운영(금수장)")
    grant = ROW | dict(id="grant", title="청년 주거비 사업", benefit="실 임차료 일부 지원")
    loan = ROW | dict(id="loan", title="청년 월세 지원 대출")
    rows = [housing, facility, loan, grant]
    options = dict(topic="월세", excluded_topics=["대출"])
    assert [p.id for p in recommend(rows, HOME, USER, topic_required=True, **options)] == ["grant"]
    preferred = recommend(rows, HOME, USER, **options)
    assert preferred[0].id == "grant"
    assert {p.id for p in preferred[1:]} == {"facility", "housing"}
    assert recommend(rows[:-1], HOME, USER, topic_required=True, **options) == []


def test_lh_multiple_periods_and_optional_extraction():
    row = ROW | dict(id="lh-1", source="lh", title="행복주택 공고", region="서울특별시",
                     originalUrl="https://apply.lh.or.kr/notice", updatedAt="2024.01.03",
                     eligibility="연령: 60~70세\n다른 신청 유형", status="공고 확인",
                     period="2020.01.01 ~ 2020.02.02\n2090.01.03 ~ 2090.01.05")
    assert recommend([row], HOME, USER)
    row["lhDisplay"] = {"targets": ["청년", "고령자"], "common": ["동의서"]}
    policy, = recommend([row], HOME, USER)
    checks = " ".join(policy.checks)
    assert "2090-01-03" in checks and "청년" in checks and "동의서" in checks
    assert "별도 주택" in checks and policy.eligibility == "needs_check"


def test_lh_use_only_matching_complex_address_and_schedule():
    row = ROW | dict(id="lh-12", source="lh", title="행복주택 모집", region="서울특별시",
                     benefit="가 단지\n서울특별시 강남구 가로 1\n\n나 단지\n서울특별시 노원구 나로 2",
                     period="가 단지\n2090.01.01 ~ 2090.02.02\n\n나 단지\n2091.01.03 ~ 2091.01.05")
    policy, = recommend([row], HOME, USER)
    assert "2091-01-03" in " ".join(policy.checks)
    assert not recommend([row], HOME.model_copy(update={"region": "서울 용산구"}), USER)
    assert not recommend([row | {"period": row["period"].replace("2091", "2020")}], HOME, USER)


@pytest.mark.parametrize("home,field", [
    (None, "selected_property"), (HOME.model_copy(update={"region": None}), "selected_property_region"),
    (HOME.model_copy(update={"region": "노원구"}), "selected_property_region"),
])
def test_missing_property_does_not_query_spring(home, field):
    reply = execute(lambda _: pytest.fail("unexpected request"), home)
    assert reply.status == "needs_input" and reply.missing_fields == [field]


def test_empty_is_distinct_from_upstream_errors():
    assert execute(lambda _: httpx.Response(200, json={"items": []})).status == "empty"
    for response, code in [
        (httpx.Response(503, text="secret"), "SPRING_UNAVAILABLE"),
        (httpx.Response(200, json={"items": [], "sources": [{"status": "FAILED"}]}), "SPRING_UNAVAILABLE"),
        (httpx.Response(200, json={"bad": "secret"}), "SPRING_CONTEXT_INVALID"),
    ]:
        with pytest.raises(CoordinationError) as error:
            execute(lambda _: response)
        assert error.value.code == code and "secret" not in str(error.value)


def test_address_is_minimized():
    assert region_from_address("경기도 광주시 송정동 123") == "경기 광주시"
    assert region_from_address("서울특별시 노원구 공릉로 123") == "서울 노원구"
    assert region_from_address("노원구 공릉로 123") is None
    assert region_from_address("서울 근처") is None


@pytest.mark.parametrize("region,home,changes", [
    ("경기", "경기도 수원시", {"title": "2026년 평택시 청년 전월세 지원"}),
    ("강원", "강원 원주시", {"organization": "강원특별자치도 영월군"}),
    ("서울", "서울 노원구", {"organization": "서울특별시 관악구 주택과"}),
    ("광주광역시", "경기도 광주시", {}),
])
def test_local_program_outside_home_district(region, home, changes):
    item = ROW | {"region": region} | changes
    assert not recommend([item], HOME.model_copy(update={"region": home}), USER)


@pytest.mark.parametrize("address,expected", [("서울시 노원구 공릉로 123", "ok"), ("", "waiting")])
@pytest.mark.parametrize("inject_property", [False, True])
def test_opt_in_v1_turn_with_owner_snapshot(monkeypatch, tmp_path, address, expected, inject_property):
    monkeypatch.setenv("MARU_STATE_DB", str(tmp_path / "state.db"))
    monkeypatch.setenv("MARU_SPRING_ORIGIN", "http://localhost:8080")
    monkeypatch.setenv("MARU_POLICY_ENABLED", "1")
    monkeypatch.delenv("OPENAI_API_KEY", raising=False)
    home = {"id": "h", "title": "집", "address": address, "rent": 50, "deposit": 1000}
    journey = {"area": {"city": "부산", "name": "광안동"},
               "regions": {"부산 광안동": {"selectedId": "h", "homes": [home]}}}
    routes = {"/api/users/me": {"userId": "alice"}, "/api/my/state/conditions": {"dealType": "월세"},
              "/api/my/state/journey": journey, "/api/my/contract-files": [],
              "/api/housing-policies/library": {"items": [ROW]}}
    seen = []

    def handler(request):
        seen.append(request.url.path)
        return httpx.Response(200, json=routes[request.url.path])

    client = httpx.AsyncClient
    monkeypatch.setattr(httpx, "AsyncClient", lambda **kw: client(**(kw | {"transport": httpx.MockTransport(handler)})))
    headers = {"Authorization": "Bearer " + "s"*32, "X-Authenticated-User": "alice",
               "X-User-Authorization": "Bearer test"}
    from app.orchestration.property_integration import property_registry
    async def no_property_call(call):
        raise AssertionError("Policy matching must not call property search")
    prop = property_registry(no_property_call, version="local") if inject_property else None
    http = TestClient(create_app(service_token="s"*32, property_agents=prop))
    path = "/internal/ai/v1/conversations"
    cid = http.post(path, headers=headers).json()["conversation_id"]
    response = http.post(f"{path}/{cid}/turns", headers=headers,
                         json={"request_id": str(uuid4()), "expected_revision": 0, "message": "정책 분석"})
    assert response.status_code == 200 and response.json()["status"] == expected
    assert ("/api/housing-policies/library" in seen) == (expected == "ok")
    if expected == "ok":
        assert response.json()["data"]["policies"][0]["id"] == ROW["id"]
        assert "공릉로" not in response.text


def test_requested_exclusion_removes_matching_policy():
    items = [ROW, ROW | {"id": "other", "title": "청년 주거 지원"}]
    assert [p.id for p in recommend(items, HOME, USER, excluded_topics=["월세"])] == ["other"]


def test_excluding_loans_recognizes_financing_but_keeps_unrelated_benefits():
    rows = [ROW | {"id":"loan","title":"청년 주거 융자"},
            ROW | {"id":"cash","title":"청년 월세 지원","benefit":"대출 이용 여부와 무관하게 지급"}]
    assert [p.id for p in recommend(rows, HOME, USER, excluded_topics=["대출"])] == ["cash"]
