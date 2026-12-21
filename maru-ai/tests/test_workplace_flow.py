import asyncio
import json
from uuid import uuid4

import httpx
import pytest

from app.orchestration.agents import AgentRegistry
from app.orchestration.gateway import Principal, SpringGateway
from app.orchestration.interpreter import RuleInterpreter
from app.orchestration.models import Turn
from app.orchestration.service import Orchestrator
from app.orchestration.store import StateStore


WORKPLACE = {"workplaceName": "선택 근무지 A", "workplaceLatitude": 35.17,
             "workplaceLongitude": 129.13, "searchAreaCode": "ALL"}


def coordinator(tmp_path, recommendation_status=200):
    calls = []

    def handler(request):
        if request.url.path == "/api/users/me":
            return httpx.Response(200, json={"userId": "alice"})
        if request.url.path == "/api/my/state/conditions":
            return httpx.Response(200, json={"optionalConsent": "declined"})
        if request.url.path == "/api/my/state/journey":
            return httpx.Response(200, json={})
        if request.url.path == "/api/my/contract-files":
            return httpx.Response(200, json=[])
        if request.url.path == "/api/recommendations/neighborhoods":
            assert request.method == "POST"
            calls.append(json.loads(request.content))
            return httpx.Response(recommendation_status, json={"stage": "COMMUTE", "candidates": [{
                "regionCode": "26110", "name": "부산 테스트동", "latitude": 35.16, "longitude": 129.12,
                "status": "MATCHED", "commute": {"minutes": 25, "lookupStatus": "AVAILABLE", "source": "ROUTE_API"},
            }]})
        raise AssertionError(f"Unexpected endpoint: {request.url.path}")

    store = StateStore(tmp_path / "coordinator.sqlite")
    service = Orchestrator(store, SpringGateway("http://localhost:8080", httpx.MockTransport(handler)),
                           RuleInterpreter(), AgentRegistry())
    return service, calls, store.create("alice")


def send(service, conversation, message, selection=WORKPLACE):
    values = {"request_id": uuid4(), "expected_revision": service.store.read("alice", conversation.id).revision,
              "message": message}
    if selection is not None:
        values["workplaceSelection"] = selection
    return asyncio.run(service.turn(Principal("alice", "Bearer fake-test-token"), conversation.id, Turn(**values)))


def test_questions_keep_selected_workplace_and_call_commute_only_after_conditions(tmp_path):
    service, calls, conversation = coordinator(tmp_path)
    first = send(service, conversation, "동네 추천")
    assert first.status == "needs_input" and "transport_mode" in first.missing_fields and not calls
    second = send(service, conversation, "버스만")
    assert second.status == "needs_input" and second.missing_fields == ["max_commute_minutes"] and not calls
    third = send(service, conversation, "통근 30분")
    assert third.status == "ok" and third.data["stage"] == "COMMUTE"
    assert third.data["candidates"][0]["commute"]["minutes"] == 25
    assert len(calls) == 1
    assert calls[0]["commute"]["workplaceLatitude"] == WORKPLACE["workplaceLatitude"]
    assert calls[0]["commute"]["workplaceLongitude"] == WORKPLACE["workplaceLongitude"]
    assert calls[0]["commute"]["mode"] == "BUS_ONLY"
    assert calls[0]["commute"]["maxCommuteMinutes"] == 30
    assert service.store.read("alice", conversation.id).pending_intent is None


def test_new_workplace_never_uses_old_coordinates(tmp_path):
    service, calls, first = coordinator(tmp_path)
    assert send(service, first, "동네 추천 버스만 통근 30분").status == "ok"
    second = service.store.create("alice")
    selection = WORKPLACE | {"workplaceName": "선택 근무지 B", "workplaceLatitude": 37.51, "workplaceLongitude": 127.06}
    assert send(service, second, "동네 추천 버스만 통근 30분", selection).status == "ok"
    assert len(calls) == 2
    assert calls[-1]["commute"]["workplaceName"] == "선택 근무지 B"
    assert calls[-1]["commute"]["workplaceLatitude"] == 37.51
    assert calls[-1]["commute"]["workplaceLongitude"] == 127.06


def test_missing_selection_cannot_reuse_previous_coordinates(tmp_path):
    service, calls, conversation = coordinator(tmp_path)
    assert send(service, conversation, "동네 추천").status == "needs_input"
    missing = send(service, conversation, "동네 추천 버스만 통근 30분", None)
    assert missing.status == "needs_input" and "workplace_coordinates" in missing.missing_fields
    assert not calls
    assert send(service, conversation, "동네 추천", WORKPLACE).status == "ok"
    assert len(calls) == 1


@pytest.mark.parametrize("status", [429, 503])
def test_commute_failure_is_not_reported_as_success(tmp_path, status):
    service, calls, conversation = coordinator(tmp_path, status)
    reply = send(service, conversation, "동네 추천 버스만 통근 30분")
    assert reply.status == "error" and reply.error_code == "SPRING_UNAVAILABLE" and not reply.data
    assert len(calls) == 1
