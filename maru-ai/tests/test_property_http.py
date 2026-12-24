"""Transport contract checks without network access or user data."""
import asyncio
import json
from types import SimpleNamespace
from uuid import uuid4

import httpx
import pytest
from fastapi.testclient import TestClient

from app.orchestration.errors import CoordinationError
from app.orchestration.agents import Adapter, AgentRegistry
from app.orchestration.models import Agent, AgentCall, Conditions, Intent
from app.orchestration.property_http import PropertyHttpClient
from app.orchestration.property_integration import property_registry
from app.main import create_app


def sample_call():
    return AgentCall(request_id=uuid4(), conversation_id=uuid4(), condition_version=1,
                     agent=Agent.PROPERTY, intent=Intent.PROPERTY_SEARCH,
                     conditions=Conditions(region="부산 수영구 광안동", lease_type="MONTHLY"))


def sample_reply(call, **changes):
    return {"request_id": str(call.request_id), "conversation_id": str(call.conversation_id),
            "condition_version": call.condition_version, "agent": "property_search",
            "status": "ok", "source_kind": "real", "data": {"candidates": []}} | changes


def test_mock_transport_and_registry_validate_response():
    call = sample_call()
    requests = []

    def handle(request):
        requests.append(request)
        return httpx.Response(200, json=sample_reply(call))

    client = PropertyHttpClient("https://agent.example", "x" * 32,
                                transport=httpx.MockTransport(handle))
    result = asyncio.run(property_registry(client, version="proposed-v1").execute(call))
    assert result.data == {"candidates": []}
    assert str(requests[0].url) == "https://agent.example/internal/agents/property-search"
    assert requests[0].headers["authorization"] == "Bearer " + "x" * 32
    assert json.loads(requests[0].content)["request_id"] == str(call.request_id)
    assert "user_authorization" not in requests[0].content.decode()


@pytest.mark.parametrize("base,token", [
    ("http://agent.example", "x" * 32),
    ("https://user:pass@agent.example", "x" * 32),
    ("https://agent.example/path", "x" * 32),
    ("https://agent.example:bad", "x" * 32),
    ("https://agent.example:0", "x" * 32),
    ("https://agent .example", "x" * 32),
    ("https://-bad.example", "x" * 32),
    ("https://bad..example", "x" * 32),
    ("https://example.com:", "x" * 32),
    ("https://999.999.999.999", "x" * 32),
    ("https://bad_.example", "x" * 32),
    ("https://agent.example", "short"),
    ("https://agent.example", "x" * 31 + "\n"),
])
def test_configuration_rejects_invalid_destination_or_token(base, token):
    with pytest.raises(ValueError):
        PropertyHttpClient(base, token)


@pytest.mark.parametrize("mode,code", [
    ("redirect", "AGENT_FAILED"), ("unauthorized", "AGENT_FAILED"),
    ("oversize", "AGENT_RESPONSE_TOO_LARGE"), ("invalid", "AGENT_SCHEMA_INVALID"),
    ("timeout", "AGENT_TIMEOUT"), ("network", "AGENT_UNAVAILABLE"),
])
def test_transport_failures_are_bounded_and_do_not_leak(mode, code):
    def handle(request):
        if mode == "redirect":
            return httpx.Response(302, headers={"location": "https://other.example/"})
        if mode == "unauthorized":
            return httpx.Response(401, text="secret upstream details")
        if mode == "oversize":
            return httpx.Response(200, content=b"x" * (64 * 1024 + 1))
        if mode == "invalid":
            return httpx.Response(200, content=b"not json")
        if mode == "timeout":
            raise httpx.ReadTimeout("private details", request=request)
        raise httpx.ConnectError("private details", request=request)

    client = PropertyHttpClient("https://agent.example", "x" * 32,
                                transport=httpx.MockTransport(handle))
    with pytest.raises(CoordinationError) as caught:
        asyncio.run(client(sample_call()))
    assert caught.value.code == code
    assert "private" not in str(caught.value)


def test_registry_rejects_wrong_context_and_unverified_region():
    call = sample_call()
    payload = sample_reply(call, conversation_id=str(uuid4()))
    client = PropertyHttpClient("https://agent.example", "x" * 32,
                                transport=httpx.MockTransport(lambda request: httpx.Response(200, json=payload)))
    registry = property_registry(client, version="proposed-v1")
    with pytest.raises(CoordinationError) as caught:
        asyncio.run(registry.execute(call))
    assert caught.value.code == "AGENT_CONTEXT_MISMATCH"
    payload.update(sample_reply(call, data={"candidates": [{"region": "부산 수영구 광안동", "properties": []}]}))
    with pytest.raises(CoordinationError) as caught:
        asyncio.run(registry.execute(call))
    assert caught.value.code == "PROPERTY_REGION_UNVERIFIED"


def test_sensitive_or_unrelated_context_is_not_sent():
    calls = []
    client = PropertyHttpClient("https://agent.example", "x" * 32,
                                transport=httpx.MockTransport(lambda request: calls.append(request)))
    call = sample_call()
    call.conditions.income_won = 1_000_000
    with pytest.raises(CoordinationError) as caught:
        asyncio.run(client(call))
    assert caught.value.code == "AGENT_SCHEMA_INVALID"
    assert calls == []


def test_source_kind_is_explicit_and_mock_is_rejected_in_production():
    call = sample_call()
    payload = sample_reply(call)
    del payload["source_kind"]
    client = PropertyHttpClient("https://agent.example", "x" * 32,
                                transport=httpx.MockTransport(lambda request: httpx.Response(200, json=payload)))
    registry = property_registry(client, version="proposed-v1")
    with pytest.raises(CoordinationError) as caught:
        asyncio.run(registry.execute(call))
    assert caught.value.code == "AGENT_SCHEMA_INVALID"
    payload["source_kind"] = "mock"
    with pytest.raises(CoordinationError) as caught:
        asyncio.run(registry.execute(call))
    assert caught.value.code == "MOCK_RESULT_REJECTED"


def test_explicit_registry_can_be_mounted_without_network(tmp_path, monkeypatch):
    class FakeGateway:
        base_url = "http://localhost"
        transport = None

        def __init__(self, base_url):
            pass

        async def authorize(self, principal):
            pass

    monkeypatch.setattr("app.main.SpringGateway", FakeGateway)
    monkeypatch.setenv("MARU_STATE_DB", str(tmp_path / "state.sqlite"))
    monkeypatch.setenv("MARU_SPRING_ORIGIN", "http://localhost")
    client = PropertyHttpClient("https://agent.example", "x" * 32,
                                transport=httpx.MockTransport(lambda request: httpx.Response(500)))
    registry = property_registry(client, version="proposed-v1")
    app = create_app(service_token="s" * 32, property_agents=registry)
    with TestClient(app) as http:
        response = http.post("/internal/ai/v1/conversations", headers={
            "Authorization": "Bearer " + "s" * 32,
            "X-Authenticated-User": "test-user",
            "X-User-Authorization": "Bearer fake",
        })
    assert response.status_code == 200
    assert app.state.coordinator.agents is registry


def test_production_rejects_test_registry():
    registry = property_registry(testing=True)
    with pytest.raises(ValueError):
        create_app(service_token="s" * 32, property_agents=registry)


def test_plain_registry_cannot_bypass_region_validation():
    async def bad(call):
        return sample_reply(call, data={"candidates": [{"region": "서울", "properties": []}]})

    unguarded = AgentRegistry({Agent.PROPERTY: Adapter(bad)})
    with pytest.raises(ValueError, match="region validation"):
        create_app(service_token="s" * 32, property_agents=unguarded)
    with pytest.raises(ValueError, match="region validation"):
        create_app(orchestrator=SimpleNamespace(agents=unguarded), service_token="s" * 32)
    with pytest.raises(CoordinationError) as caught:
        asyncio.run(unguarded.execute(sample_call()))
    assert caught.value.code == "PROPERTY_REGION_UNVERIFIED"


@pytest.mark.parametrize("failure", ["timeout", "network", "unavailable"])
@pytest.mark.parametrize("retry_safe,expected", [(False, 1), (True, 2)])
def test_transient_errors_retry_only_when_explicitly_safe(failure, retry_safe, expected):
    attempts = []

    def handle(request):
        attempts.append(request)
        if failure == "timeout":
            raise httpx.ReadTimeout("timeout", request=request)
        if failure == "network":
            raise httpx.ConnectError("network", request=request)
        return httpx.Response(503)

    client = PropertyHttpClient("https://agent.example", "x" * 32,
                                transport=httpx.MockTransport(handle))
    registry = property_registry(client, version="v1", retry_safe=retry_safe)
    with pytest.raises(CoordinationError) as caught:
        asyncio.run(registry.execute(sample_call()))
    assert len(attempts) == expected
    assert caught.value.retryable is retry_safe


def test_non_transient_error_is_never_retried():
    attempts = []

    def handle(request):
        attempts.append(request)
        return httpx.Response(401)

    client = PropertyHttpClient("https://agent.example", "x" * 32,
                                transport=httpx.MockTransport(handle))
    registry = property_registry(client, version="v1", retry_safe=True)
    with pytest.raises(CoordinationError) as caught:
        asyncio.run(registry.execute(sample_call()))
    assert len(attempts) == 1 and not caught.value.retryable


def test_safe_retry_can_recover_after_transient_failure():
    call = sample_call()
    attempts = []

    def handle(request):
        attempts.append(request)
        if len(attempts) == 1:
            raise httpx.ReadTimeout("timeout", request=request)
        return httpx.Response(200, json=sample_reply(call))

    client = PropertyHttpClient("https://agent.example", "x" * 32,
                                transport=httpx.MockTransport(handle))
    result = asyncio.run(property_registry(client, version="v1", retry_safe=True).execute(call))
    assert len(attempts) == 2 and result.status == "ok"
    assert attempts[0].content == attempts[1].content


@pytest.mark.parametrize("base", ["https://agent.example", "https://agent.example:443",
                                  "http://localhost:8080", "http://127.0.0.1:8080",
                                  "http://[::1]:8080", "https://[2001:db8::1]"])
def test_valid_service_origins_are_accepted(base):
    assert PropertyHttpClient(base, "x" * 32).base_url == base
