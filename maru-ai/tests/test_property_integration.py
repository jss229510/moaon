"""First-stage contract checks; synthetic clients and temporary SQLite only."""
import asyncio
import time
from uuid import uuid4

import pytest
import httpx
from pydantic import ValidationError

from app.orchestration.agents import Adapter, AgentRegistry
from app.orchestration.errors import CoordinationError
from app.orchestration.gateway import Principal, SpringGateway, map_snapshot
from app.orchestration.models import Agent, AgentReply, CachedResult, Conditions, Context, Intent, Interpretation, Property, Turn
from app.orchestration.property_integration import property_registry
from app.orchestration.policy_integration import register_policy_agent
from app.orchestration.service import Orchestrator
from app.orchestration.store import StateStore


class Gateway:
    def __init__(self):
        self.context = Context(conditions=Conditions(region="부산 광안동", deposit_won=10_000_000,
                                                     monthly_rent_won=500_000, lease_type="MONTHLY"))

    async def authorize(self, principal):
        if principal.owner != "alice":
            raise CoordinationError("USER_AUTH_REJECTED", 403)

    async def snapshot(self, principal):
        return self.context.model_copy(deep=True)


class Interpreter:
    intent = Intent.PROPERTY_SEARCH

    async def interpret(self, message, conditions, *, income_consent=False):
        return Interpretation(intent=self.intent)


def reply(call, status="ok", **changes):
    values = dict(request_id=call.request_id, conversation_id=call.conversation_id,
                  condition_version=call.condition_version, agent=call.agent,
                  property_id=call.property.id if call.property else None, document_id=None,
                  status=status, data={"candidates": []} if status == "ok" else {}, source_kind="mock")
    return AgentReply(**(values | changes))


def turn(service, state, message="매물 찾아줘"):
    current = service.store.read("alice", state.id)
    return asyncio.run(service.turn(Principal("alice", "Bearer fake"), state.id,
                       Turn(request_id=uuid4(), expected_revision=current.revision, message=message)))


def test_no_configuration_does_not_create_fake_success(tmp_path):
    service = Orchestrator(StateStore(tmp_path / "test.sqlite"), Gateway(), Interpreter(), property_registry())
    state = service.store.create("alice")
    result = turn(service, state)
    assert result.status == "error" and result.error_code == "AGENT_UNAVAILABLE" and not result.data


@pytest.mark.parametrize("status", ["ok", "empty", "needs_input"])
def test_property_contract_and_minimal_conditions(tmp_path, status):
    calls = []

    async def client(call):
        calls.append(call)
        return reply(call, status, missing_fields=["room_type"] if status == "needs_input" else [])

    gateway = Gateway()
    service = Orchestrator(StateStore(tmp_path / "test.sqlite"), gateway, Interpreter(),
                           property_registry(client, version="property-test-v1", testing=True))
    state = service.store.create("alice")
    result = turn(service, state)
    assert result.status == status and len(calls) == 1
    assert calls[0].agent == Agent.PROPERTY and calls[0].conditions.region == "부산 광안동"
    assert calls[0].conditions.income_won is None and calls[0].conditions.workplace is None
    assert calls[0].property is None and calls[0].properties == [] and calls[0].document is None


@pytest.mark.parametrize("failure", ["context", "schema", "error", "mock_in_production"])
def test_invalid_or_nonproduction_responses_are_rejected(tmp_path, failure):
    async def client(call):
        if failure == "context":
            return reply(call, conversation_id=uuid4())
        if failure == "schema":
            return reply(call, data={"candidates": [{"region": "부산", "properties": [{"id": "x"}]}]})
        if failure == "error":
            return reply(call, status="error")
        return reply(call)

    service = Orchestrator(StateStore(tmp_path / "test.sqlite"), Gateway(), Interpreter(),
                           property_registry(client, version="v1", testing=failure != "mock_in_production"))
    result = turn(service, service.store.create("alice"))
    assert result.status == "error" and not result.data
    assert result.error_code == {"context": "AGENT_CONTEXT_MISMATCH", "schema": "AGENT_SCHEMA_INVALID",
                                 "error": "AGENT_FAILED", "mock_in_production": "MOCK_RESULT_REJECTED"}[failure]


def test_selected_property_handoff_to_policy_after_owned_snapshot(tmp_path):
    calls = []
    home = Property(id="test-home", title="가상 매물", region="부산 광안동", deposit_won=9_000_000,
                    monthly_rent_won=450_000, maintenance_won=70_000, area_square_meters=20)

    async def property_client(call):
        return reply(call, data={"candidates": [{"region": home.region, "properties": [home.model_dump(mode="json")]}]})

    async def policy_client(call):
        calls.append(call)
        return reply(call, data={"policies": []})

    gateway = Gateway()
    parser = Interpreter()
    registry = property_registry(property_client, version="v1", testing=True,
                                 region_validator=lambda requested, returned: requested == returned)
    registry = register_policy_agent(registry, policy_client, version="policy-test-v1")
    service = Orchestrator(StateStore(tmp_path / "test.sqlite"), gateway, parser, registry)
    state = service.store.create("alice")
    assert turn(service, state).data["candidates"][0]["properties"][0]["id"] == home.id
    parser.intent = Intent.POLICY
    assert turn(service, state, "정책 분석").status == "waiting" and not calls
    # Simulates an already-confirmed owner-scoped Spring snapshot, not a real selection write.
    gateway.context.properties = [home]
    gateway.context.selected_property_id = home.id
    result = turn(service, state, "정책 분석")
    assert result.status == "ok" and len(calls) == 1
    assert calls[0].property == home
    assert calls[0].conditions.deposit_won == 10_000_000
    assert calls[0].property.deposit_won == 9_000_000


@pytest.mark.parametrize("candidate_region,property_region,validator,expected", [
    ("서울", "서울", lambda requested, returned: requested == returned, "AGENT_RESOURCE_MISMATCH"),
    ("부산 광안동", "서울", lambda requested, returned: requested == returned, "AGENT_RESOURCE_MISMATCH"),
    ("부산 광안동", "부산 광안동", None, "PROPERTY_REGION_UNVERIFIED"),
    ("부산 광안동", "부산 광안동", lambda requested, returned: "yes", "PROPERTY_REGION_UNVERIFIED"),
])
def test_property_region_requires_verified_candidate_and_each_property(tmp_path, candidate_region, property_region, validator, expected):
    async def client(call):
        home = Property(id="home", title="가상 매물", region=property_region)
        return reply(call, data={"candidates": [{"region": candidate_region, "properties": [home.model_dump(mode="json")]}]})

    service = Orchestrator(StateStore(tmp_path / "test.sqlite"), Gateway(), Interpreter(),
                           property_registry(client, version="v1", testing=True, region_validator=validator))
    result = turn(service, service.store.create("alice"))
    assert result.status == "error" and result.error_code == expected and not result.data


def test_region_validator_exception_does_not_expose_details(tmp_path):
    async def client(call):
        return reply(call, data={"candidates": [{"region": "부산", "properties": []}]})

    def validator(requested, returned):
        raise RuntimeError("private details")

    service = Orchestrator(StateStore(tmp_path / "test.sqlite"), Gateway(), Interpreter(),
                           property_registry(client, version="v1", testing=True, region_validator=validator))
    result = turn(service, service.store.create("alice"))
    assert result.status == "error" and result.error_code == "PROPERTY_REGION_UNVERIFIED" and not result.data


def test_pre_guard_cached_result_is_not_reused(tmp_path):
    async def client(call):
        return reply(call, data={"candidates": [{"region": "서울", "properties": []}]})

    store = StateStore(tmp_path / "test.sqlite")
    old_registry = AgentRegistry({Agent.PROPERTY: Adapter(client, test_only=True, version="v1")}, testing=True)
    old_service = Orchestrator(store, Gateway(), Interpreter(), old_registry)
    state = store.create("alice")
    assert turn(old_service, state).status == "ok"
    new_service = Orchestrator(store, Gateway(), Interpreter(),
                               property_registry(client, version="v1", testing=True))
    result = turn(new_service, state)
    assert result.status == "error" and result.error_code == "PROPERTY_REGION_UNVERIFIED" and not result.data


@pytest.mark.parametrize("mode", ["search", "previous", "replay"])
def test_cached_property_result_rechecks_changed_validator(tmp_path, mode):
    async def client(call):
        return reply(call, data={"candidates": [{"region": "부산 광안동", "properties": []}]})

    gateway, parser = Gateway(), Interpreter()
    registry = property_registry(client, version="v1", testing=True, region_validator=lambda a, b: True)
    service = Orchestrator(StateStore(tmp_path / "test.sqlite"), gateway, parser, registry)
    state = service.store.create("alice")
    request = Turn(request_id=uuid4(), expected_revision=0, message="매물 찾아줘")
    first = asyncio.run(service.turn(Principal("alice", "Bearer fake"), state.id, request))
    assert first.status == "ok"
    registry.region_validator = lambda a, b: False
    if mode == "replay":
        result = asyncio.run(service.turn(Principal("alice", "Bearer fake"), state.id, request))
        assert result.status == "stale" and not result.data
    else:
        parser.intent = Intent.PREVIOUS if mode == "previous" else Intent.PROPERTY_SEARCH
        result = turn(service, state)
        assert not result.data.get("candidates") and not result.data.get("results")
        assert result.status == ("empty" if mode == "previous" else "error")


def test_valid_property_cache_is_reused_and_previous_receipt_is_not_replayed(tmp_path):
    calls = []

    async def client(call):
        calls.append(call)
        return reply(call, data={"candidates": [{"region": "부산 광안동", "properties": []}]})

    parser = Interpreter()
    registry = property_registry(client, version="v1", testing=True, region_validator=lambda a, b: True)
    service = Orchestrator(StateStore(tmp_path / "test.sqlite"), Gateway(), parser, registry)
    state = service.store.create("alice")
    assert turn(service, state).status == "ok"
    assert turn(service, state).status == "ok" and len(calls) == 1
    parser.intent = Intent.PREVIOUS
    current = service.store.read("alice", state.id)
    request = Turn(request_id=uuid4(), expected_revision=current.revision, message="이전 결과")
    principal = Principal("alice", "Bearer fake")
    assert asyncio.run(service.turn(principal, state.id, request)).status == "ok"
    registry.region_validator = lambda a, b: False
    replay = asyncio.run(service.turn(principal, state.id, request))
    assert replay.status == "stale" and not replay.data


@pytest.mark.parametrize("mode", ["property", "previous"])
def test_receipt_uses_original_property_result_age(tmp_path, monkeypatch, mode):
    now = time.time()
    monkeypatch.setattr("app.orchestration.service.time.time", lambda: now)

    async def client(call):
        return reply(call, data={"candidates": [{"region": "부산 광안동", "properties": []}]})

    parser = Interpreter()
    registry = property_registry(client, version="v1", testing=True, region_validator=lambda a, b: True)
    service = Orchestrator(StateStore(tmp_path / "test.sqlite"), Gateway(), parser, registry)
    state = service.store.create("alice")
    assert turn(service, state).status == "ok"
    monkeypatch.setattr("app.orchestration.service.time.time", lambda: now + 299)
    if mode == "previous":
        parser.intent = Intent.PREVIOUS
    current = service.store.read("alice", state.id)
    request = Turn(request_id=uuid4(), expected_revision=current.revision, message="결과 확인")
    principal = Principal("alice", "Bearer fake")
    assert asyncio.run(service.turn(principal, state.id, request)).status == "ok"
    assert asyncio.run(service.turn(principal, state.id, request)).status == "ok"
    monkeypatch.setattr("app.orchestration.service.time.time", lambda: now + 301)
    result = asyncio.run(service.turn(principal, state.id, request))
    assert result.status == "stale" and not result.data


@pytest.mark.parametrize("mode", ["property", "previous"])
def test_empty_receipt_expires_after_original_request(tmp_path, monkeypatch, mode):
    now = time.time()
    monkeypatch.setattr("app.orchestration.service.time.time", lambda: now)

    async def client(call):
        return reply(call, status="empty")

    parser = Interpreter()
    if mode == "previous":
        parser.intent = Intent.PREVIOUS
    service = Orchestrator(StateStore(tmp_path / "test.sqlite"), Gateway(), parser,
                           property_registry(client, version="v1", testing=True))
    state = service.store.create("alice")
    principal = Principal("alice", "Bearer fake")
    request = Turn(request_id=uuid4(), expected_revision=0, message="결과 확인")
    first = asyncio.run(service.turn(principal, state.id, request))
    assert first.status == "empty"
    monkeypatch.setattr("app.orchestration.service.time.time", lambda: now + 299)
    assert asyncio.run(service.turn(principal, state.id, request)) == first
    monkeypatch.setattr("app.orchestration.service.time.time", lambda: now + 300)
    replay = asyncio.run(service.turn(principal, state.id, request))
    assert replay.status == "stale" and not replay.data
    assert turn(service, state).status == "empty"


def test_empty_receipt_with_future_request_timestamp_is_stale(tmp_path, monkeypatch):
    now = time.time()
    monkeypatch.setattr("app.orchestration.service.time.time", lambda: now)

    async def client(call):
        return reply(call, status="empty")

    service = Orchestrator(StateStore(tmp_path / "test.sqlite"), Gateway(), Interpreter(),
                           property_registry(client, version="v1", testing=True))
    state = service.store.create("alice")
    principal = Principal("alice", "Bearer fake")
    request = Turn(request_id=uuid4(), expected_revision=0, message="매물 검색")
    assert asyncio.run(service.turn(principal, state.id, request)).status == "empty"
    monkeypatch.setattr("app.orchestration.service.time.time", lambda: now - 1)
    replay = asyncio.run(service.turn(principal, state.id, request))
    assert replay.status == "stale" and not replay.data


def test_empty_receipt_with_invalid_request_timestamp_is_stale(tmp_path):
    async def client(call):
        return reply(call, status="empty")

    store = StateStore(tmp_path / "test.sqlite")
    service = Orchestrator(store, Gateway(), Interpreter(), property_registry(client, version="v1", testing=True))
    state, principal = store.create("alice"), Principal("alice", "Bearer fake")
    request = Turn(request_id=uuid4(), expected_revision=0, message="매물 검색")
    assert asyncio.run(service.turn(principal, state.id, request)).status == "empty"
    with store._db() as db:
        db.execute("UPDATE requests SET started=? WHERE request=?", ("invalid", str(request.request_id)))
    replay = asyncio.run(service.turn(principal, state.id, request))
    assert replay.status == "stale" and not replay.data


def test_neighborhood_previous_receipt_can_be_replayed(tmp_path):
    async def client(call):
        return reply(call, data={"candidates": [{"region": "부산 광안동", "properties": []}]})

    gateway, parser = Gateway(), Interpreter()
    gateway.context.conditions.workplace = "근무지"
    gateway.context.conditions.max_commute_minutes = 30
    gateway.context.conditions.transport_mode = "TRANSIT"
    gateway.context.workplace_coordinates_verified = True
    parser.intent = Intent.NEIGHBORHOOD
    service = Orchestrator(StateStore(tmp_path / "test.sqlite"), gateway, parser,
                           AgentRegistry({Agent.NEIGHBORHOOD: Adapter(client, test_only=True)}, testing=True))
    state = service.store.create("alice")
    assert turn(service, state).status == "ok"
    parser.intent = Intent.PREVIOUS
    request = Turn(request_id=uuid4(), expected_revision=service.store.read("alice", state.id).revision, message="이전 결과")
    principal = Principal("alice", "Bearer fake")
    first = asyncio.run(service.turn(principal, state.id, request))
    replay = asyncio.run(service.turn(principal, state.id, request))
    assert first.status == "ok" and replay == first


def test_duplicate_snapshot_property_ids_are_rejected():
    journey = {"area": {"city": "부산", "name": "광안동"}, "regions": {"부산 광안동": {
        "homes": [{"id": "same", "title": "집 1"}, {"id": "same", "title": "집 2"}], "selectedId": "same"}}}
    with pytest.raises(ValidationError):
        map_snapshot({}, journey, [])


def test_spring_gateway_rejects_duplicate_snapshot_without_external_call():
    journey = {"area": {"city": "부산", "name": "광안동"}, "regions": {"부산 광안동": {
        "homes": [{"id": "same", "title": "집 1"}, {"id": "same", "title": "집 2"}], "selectedId": "same"}}}
    responses = {"/api/users/me": {"userId": "alice"}, "/api/my/state/conditions": {},
                 "/api/my/state/journey": journey, "/api/my/contract-files": []}
    gateway = SpringGateway("http://localhost:8080", httpx.MockTransport(
        lambda request: httpx.Response(200, json=responses[request.url.path])))
    with pytest.raises(CoordinationError, match="SPRING_CONTEXT_INVALID"):
        asyncio.run(gateway.snapshot(Principal("alice", "Bearer fake")))


def test_replay_with_missing_property_cache_is_stale(tmp_path):
    async def client(call):
        return reply(call, data={"candidates": [{"region": "부산 광안동", "properties": []}]})

    store = StateStore(tmp_path / "test.sqlite")
    registry = property_registry(client, version="v1", testing=True, region_validator=lambda a, b: True)
    service = Orchestrator(store, Gateway(), Interpreter(), registry)
    state = store.create("alice")
    principal = Principal("alice", "Bearer fake")
    request = Turn(request_id=uuid4(), expected_revision=0, message="매물 검색")
    assert asyncio.run(service.turn(principal, state.id, request)).status == "ok"
    stored = store.read("alice", state.id)
    stored.result_cache.clear()
    # Simulates a legacy or missing cache while preserving the original receipt and revision.
    with store._db() as db:
        db.execute("UPDATE conversations SET state=? WHERE id=?", (stored.model_dump_json(), str(state.id)))
    replay = asyncio.run(service.turn(principal, state.id, request))
    assert replay.status == "stale" and not replay.data


def test_previous_receipt_does_not_confuse_identical_other_agent_result(tmp_path):
    async def client(call):
        return reply(call, data={"candidates": [{"region": "부산 광안동", "properties": []}]})

    store, parser = StateStore(tmp_path / "test.sqlite"), Interpreter()
    registry = property_registry(client, version="v1", testing=True, region_validator=lambda a, b: True)
    service = Orchestrator(store, Gateway(), parser, registry)
    state, principal = store.create("alice"), Principal("alice", "Bearer fake")
    assert turn(service, state).status == "ok"
    parser.intent = Intent.PREVIOUS
    request = Turn(request_id=uuid4(), expected_revision=1, message="이전 결과")
    assert asyncio.run(service.turn(principal, state.id, request)).status == "ok"
    stored = store.read("alice", state.id)
    old = stored.result_cache.pop(Agent.PROPERTY.value)
    stored.result_cache[Agent.NEIGHBORHOOD.value] = CachedResult(
        fingerprint=old.fingerprint, agent=Agent.NEIGHBORHOOD, data=old.data,
        created_at=old.created_at, adapter_versions={Agent.NEIGHBORHOOD.value: "unavailable"})
    with store._db() as db:
        db.execute("UPDATE conversations SET state=? WHERE id=?", (stored.model_dump_json(), str(state.id)))
    replay = asyncio.run(service.turn(principal, state.id, request))
    assert replay.status == "stale" and not replay.data


def test_property_response_without_region_is_rejected(tmp_path):
    async def client(call):
        return reply(call, data={"candidates": [{"region": "부산 광안동", "properties": [
            {"id": "home", "title": "집", "region": None}]}]})

    service = Orchestrator(StateStore(tmp_path / "test.sqlite"), Gateway(), Interpreter(),
                           property_registry(client, version="v1", testing=True, region_validator=lambda a, b: True))
    result = turn(service, service.store.create("alice"))
    assert result.status == "error" and result.error_code == "AGENT_SCHEMA_INVALID" and not result.data


@pytest.mark.parametrize("separate_candidates", [False, True])
def test_duplicate_property_ids_rejected(tmp_path, separate_candidates):
    async def client(call):
        homes = [Property(id="same", title=title, region="부산 광안동").model_dump(mode="json") for title in ("집 1", "집 2")]
        candidates = ([{"region": "부산 광안동", "properties": [home]} for home in homes] if separate_candidates
                      else [{"region": "부산 광안동", "properties": homes}])
        return reply(call, data={"candidates": candidates})

    service = Orchestrator(StateStore(tmp_path / "test.sqlite"), Gateway(), Interpreter(),
                           property_registry(client, version="v1", testing=True, region_validator=lambda a, b: True))
    result = turn(service, service.store.create("alice"))
    assert result.status == "error" and result.error_code == "AGENT_RESOURCE_MISMATCH" and not result.data


def test_snapshot_does_not_invent_selected_property_region_and_policy_waits(tmp_path):
    context = map_snapshot({}, {"area": {"city": "부산", "name": "광안동"},
                               "regions": {"부산 광안동": {"homes": [{"id": "h", "title": "집"}], "selectedId": "h"}}}, [])
    assert context.conditions.region == "부산 광안동" and context.properties[0].region is None
    calls = []

    async def policy_client(call):
        calls.append(call)
        return reply(call, data={"policies": []})

    gateway, parser = Gateway(), Interpreter()
    gateway.context = context
    parser.intent = Intent.POLICY
    service = Orchestrator(StateStore(tmp_path / "test.sqlite"), gateway, parser,
                           AgentRegistry({Agent.POLICY: Adapter(policy_client, test_only=True)}, testing=True))
    result = turn(service, service.store.create("alice"), "정책 분석")
    assert result.status == "waiting" and "selected_property_region" in result.missing_fields and not calls


def test_configuration_fails_closed_and_requires_explicit_version():
    async def client(call):
        return reply(call)

    for kwargs in ({"version": "v1"}, {"retry_safe": True}, {"region_validator": lambda a, b: True}):
        with pytest.raises(ValueError):
            property_registry(**kwargs)
    for bad in (None, " ", "x" * 129):
        with pytest.raises(ValueError):
            property_registry(client, version=bad)
    with pytest.raises(ValueError):
        property_registry(lambda call: None, version="v1")
    with pytest.raises(ValueError):
        property_registry(client, version="v1", region_validator="invalid")
    with pytest.raises(ValueError):
        AgentRegistry({Agent.PROPERTY: Adapter(client, test_only=True)})
