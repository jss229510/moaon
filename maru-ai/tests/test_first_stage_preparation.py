import httpx
import pytest
from fastapi.testclient import TestClient

from app.main import create_app
from app.orchestration.agents import AgentRegistry
from app.orchestration.gateway import SpringGateway
from app.orchestration.interpreter import RuleInterpreter
from app.orchestration.service import Orchestrator
from app.orchestration.store import StateStore


@pytest.fixture
def prepared(tmp_path):
    data = {"workRegion": {"sido": "경기도", "sigungu": "광명시"},
            "targetRegions": [{"sido": "서울특별시", "sigungu": "구로구"}],
            "roomTypes": ["원룸", "투룸"], "dealType": "월세",
            "depositBudget": 1100, "rentBudget": 60, "maxCommute": 30,
            "income": {"amount": 1234}, "optionalConsent": "agreed"}
    requests = []

    def handler(request):
        requests.append((request.method, request.url.path))
        if request.url.path == "/api/users/me":
            return httpx.Response(200, json={"userId": "alice"})
        if request.url.path == "/api/my/state/conditions":
            return httpx.Response(200, json=data)
        if request.url.path == "/api/my/state/journey":
            return httpx.Response(200, json={})
        if request.url.path == "/api/my/contract-files":
            return httpx.Response(200, json=[])
        raise AssertionError("Unexpected external request")

    gateway = SpringGateway("http://localhost:8080", httpx.MockTransport(handler))
    service = Orchestrator(StateStore(tmp_path / "test.sqlite"), gateway, RuleInterpreter(), AgentRegistry())
    client = TestClient(create_app(service, service_token="s" * 32, testing=True))
    headers = {"Authorization": "Bearer " + "s" * 32, "X-Authenticated-User": "alice",
               "X-User-Authorization": "Bearer test"}
    return client, headers, data, requests


def test_prepares_work_region_and_minimum_housing_conditions_without_agent_call(prepared):
    client, headers, _, requests = prepared
    response = client.get("/internal/ai/v1/first-stage-preparation", headers=headers)
    assert response.status_code == 200
    assert response.headers["cache-control"] == "no-store"
    assert response.json() == {
        "status": "ready", "candidates": [{"sido": "경기도", "sigungu": "광명시"}],
        "candidate_basis": "work_region", "missing_fields": [],
        "housing_conditions": {"deposit_won": 11000000, "monthly_rent_won": 600000,
            "lease_type": "MONTHLY", "room_types": ["원룸", "투룸"],
            "target_regions": [{"sido": "서울특별시", "sigungu": "구로구"}]},
    }
    assert all(method == "GET" for method, _ in requests)
    assert len(requests) == 4


def test_missing_work_region_and_changed_region_are_read_fresh(prepared):
    client, headers, data, _ = prepared
    data["workRegion"] = None
    result = client.get("/internal/ai/v1/first-stage-preparation", headers=headers).json()
    assert result["status"] == "needs_input" and result["missing_fields"] == ["work_region"]
    assert result["candidates"] == []
    data["workRegion"] = {"sido": "부산광역시", "sigungu": ""}
    result = client.get("/internal/ai/v1/first-stage-preparation", headers=headers).json()
    assert result["candidates"] == [{"sido": "부산광역시", "sigungu": ""}]


def test_invalid_work_region_and_unauthorized_user_are_rejected(prepared):
    client, headers, data, _ = prepared
    data["workRegion"] = {"sido": "서울특별시 123번지", "sigungu": ""}
    response = client.get("/internal/ai/v1/first-stage-preparation", headers=headers)
    assert response.status_code == 200 and response.json()["status"] == "needs_input"
    assert response.json()["candidates"] == []
    assert client.get("/internal/ai/v1/first-stage-preparation", headers=headers | {"X-Authenticated-User": "bob"}).status_code == 403
    assert client.get("/internal/ai/v1/first-stage-preparation", headers=headers | {"Authorization": "Bearer wrong"}).status_code == 401


@pytest.mark.parametrize("value,expected", [
    ("서울특별시 강남구", {"sido": "서울특별시", "sigungu": "강남구"}),
    ("부산 수영구", {"sido": "부산광역시", "sigungu": "수영구"}),
    ({"sido": "세종특별자치시", "sigungu": ""}, {"sido": "세종특별자치시", "sigungu": ""}),
    ({"sido": "서울특별시 강남구 테헤란로", "sigungu": ""}, None),
    ({"sido": "서울특별시", "sigungu": "강남구 테헤란로"}, None),
    ("서울특별시 강남구 테헤란로", None),
    ({"sido": "경기도", "sigungu": "강남구"}, None),
])
def test_legacy_and_detail_address_are_checked_against_catalog(prepared, value, expected):
    client, headers, data, _ = prepared
    data["workRegion"] = value
    result = client.get("/internal/ai/v1/first-stage-preparation", headers=headers).json()
    assert result["candidates"] == ([expected] if expected else [])
    assert result["status"] == ("ready" if expected else "needs_input")


def test_invalid_legacy_optional_fields_do_not_break_existing_conversation(prepared):
    client, headers, data, _ = prepared
    data.update(workRegion={"sido": "invalid", "sigungu": ""}, targetRegions=["bad region"], roomTypes=["unknown"])
    created = client.post("/internal/ai/v1/conversations", headers=headers).json()
    response = client.get(f"/internal/ai/v1/conversations/{created['conversation_id']}", headers=headers)
    assert response.status_code == 200
    prepared_result = client.get("/internal/ai/v1/first-stage-preparation", headers=headers).json()
    assert prepared_result["status"] == "needs_input"
    assert prepared_result["housing_conditions"]["target_regions"] == []
