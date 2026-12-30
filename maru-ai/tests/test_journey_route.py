import json
from functools import partial
from unittest.mock import AsyncMock

import httpx
import pytest
from fastapi.testclient import TestClient

from app import main


PATH = "/internal/ai/v1/journey/route"
HEADERS = {
    "Authorization": "Bearer " + "s" * 32,
    "X-Authenticated-User": "member",
    "X-User-Authorization": "Bearer synthetic-user-token",
}


@pytest.fixture
def routing(monkeypatch):
    calls = []
    answer = {"excluded_topics": [], "agent": "homes", "region": None, "rent_manwon": None, "deposit_manwon": None, "document": None, "policy_topic": None, "workplace": None, "commute_mode": None, "commute_minutes": None}

    def respond(request):
        assert request.url.path == "/v1/responses"
        calls.append(json.loads(request.content))
        content = [{"type": "output_text", "text": json.dumps(answer)}]
        return httpx.Response(200, json={"output": [{"type": "message", "content": content}]})

    authorize = AsyncMock()
    monkeypatch.setattr(main.SpringGateway, "authorize", authorize)
    monkeypatch.setenv("MARU_SPRING_ORIGIN", "http://127.0.0.1:8080")
    monkeypatch.setenv("OPENAI_API_KEY", "fixture-key")
    monkeypatch.delenv("MARU_STATE_DB", raising=False)
    monkeypatch.setattr(main, "OpenAIInterpreter", partial(main.OpenAIInterpreter, transport=httpx.MockTransport(respond)))
    with TestClient(main.create_app(service_token="s" * 32)) as client:
        yield client, answer, calls, authorize


@pytest.mark.parametrize("destination", ["homes", "policy", "contract", "clarify"])
def test_routes_only_the_message_without_creating_a_conversation(routing, destination):
    client, answer, calls, authorize = routing
    answer["agent"] = destination
    reply = client.post(PATH, headers=HEADERS, json={"message": "  청년 이사비 지원 010-1234-5678  "})
    assert reply.status_code == 200
    assert reply.json() == answer
    authorize.assert_awaited_once()
    assert len(calls) == 1
    assert calls[0]["store"] is False
    assert calls[0]["input"] == "청년 이사비 지원 [전화번호 숨김]"
    assert client.app.state.coordinator is None


def test_rejects_unauthorized_invalid_or_unconfigured_requests_before_model_call(routing, monkeypatch):
    client, _, calls, authorize = routing
    assert client.post(PATH, json={"message": "hello"}).status_code == 401
    for invalid in ({"message": " "}, {"message": "x" * 501}, {"message": "hello", "agent": "homes"}):
        assert client.post(PATH, headers=HEADERS, json=invalid).status_code == 422
    monkeypatch.delenv("OPENAI_API_KEY")
    reply = client.post(PATH, headers=HEADERS, json={"message": "hello"})
    assert reply.status_code == 503
    assert reply.json()["error_code"] == "SERVICE_NOT_CONFIGURED"
    authorize.assert_not_awaited()
    assert calls == []


def test_unknown_model_destination_cannot_select_a_screen(routing):
    client, answer, _, _ = routing
    answer["agent"] = "unknown-screen"
    reply = client.post(PATH, headers=HEADERS, json={"message": "hello"})
    assert reply.status_code == 502
    assert reply.json()["error_code"] == "LLM_SCHEMA_INVALID"
