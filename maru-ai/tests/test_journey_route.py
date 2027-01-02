import json
from functools import partial
from unittest.mock import AsyncMock

import httpx
import pytest
from fastapi.testclient import TestClient

from app import main
from journey_agent.direct_listings import ListingQuery, find_listings


PATH = "/internal/ai/v1/journey/route"
HEADERS = {
    "Authorization": "Bearer " + "s" * 32,
    "X-Authenticated-User": "member",
    "X-User-Authorization": "Bearer synthetic-user-token",
}


@pytest.fixture
def routing(monkeypatch):
    calls = []
    answer = {"excluded_topics": [], "agent": "homes", "region": None, "rent_manwon": None, "deposit_manwon": None, "document": None, "topic_required": False, "policy_topic": None, "workplace": None, "commute_mode": None, "commute_minutes": None}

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


@pytest.mark.parametrize("amount", ["1000만원", "1,000만 원", "천만 원"])
@pytest.mark.anyio
async def test_deposit_reaches_listing_search_in_won(routing, amount):
    client, answer, _, _ = routing
    answer.update(region="서울 금천구", deposit_manwon=100, rent_manwon=50)
    message = f"서울 금천구에서 보증금 {amount} 이하, 월세 50만원 이하인 집을 찾아줘"
    response = client.post(PATH, headers=HEADERS, json={"message": message})
    assert response.status_code == 200
    route = response.json()
    assert route["deposit_manwon"] == 1000
    query = ListingQuery.model_validate({key: route[key] for key in ("region", "deposit_manwon", "rent_manwon")})
    search = AsyncMock(return_value={"listings": []})
    await find_listings(query, {}, search)
    search.assert_awaited_once_with("서울 금천구", {
        "leaseType": "MONTHLY", "maxDepositWon": 10_000_000, "maxMonthlyRentWon": 500_000, "roomType": None,
    })


@pytest.mark.parametrize("message, deposit", [
    ("보증금 1000만원 말고 2000만원 이하로 찾아줘", 2000),
    ("보증금 1000만원은 제외하고 월세만 봐줘", None),
    ("보증금 1000만원에서 보증금 500만원으로 변경해줘", 500),
])
def test_does_not_replace_a_negated_or_superseded_deposit(routing, message, deposit):
    client, answer, _, _ = routing
    answer["deposit_manwon"] = deposit
    assert client.post(PATH, headers=HEADERS, json={"message": message}).json()["deposit_manwon"] == deposit
