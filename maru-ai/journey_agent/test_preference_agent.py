"""외부 API 호출 없이 마루의 생활선호 해석과 내부 API 경로를 검증하는 회귀 테스트."""
import json
import unittest
from unittest.mock import AsyncMock, patch

import httpx
from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse

from app.orchestration.errors import CoordinationError
from journey_agent.preference_agent import PreferenceSuggestion, interpret_preferences
from journey_agent.preference_routes import create_preference_router


def card(card_id, minutes=None, *, action="SELECT", running=False, first_priority=False):
    return {
        "id": card_id,
        "action": action,
        "minutes": minutes,
        "running": running,
        "firstPriority": first_priority,
    }


def model_transport(payload, *, status=200, completion="completed", requests=None):
    def handle(request):
        if requests is not None:
            requests.append(request)
        return httpx.Response(status, json={
            "status": completion,
            "output": [{"type": "message", "content": [{
                "type": "output_text", "text": json.dumps(payload, ensure_ascii=False),
            }]}],
        })

    return httpx.MockTransport(handle)


class PreferenceAgentTests(unittest.IsolatedAsyncioTestCase):
    async def suggest(self, message, cards, *, saved=None, requests=None):
        return await interpret_preferences(
            message, api_key="fixture", current_walk_minutes=saved,
            transport=model_transport({"cards": cards, "memo": None}, requests=requests),
        )

    async def test_explicit_minutes_belong_to_correct_card(self):
        message = "편의점 도보 5분 안이고 공원도 가까웠으면 좋겠어요."
        cards = [card("CONVENIENCE_STORE", 5), card("PARK")]
        requests = []
        result = await self.suggest(message, cards, requests=requests)

        self.assertEqual(result.model_dump(), {"cards": cards, "memo": None})
        self.assertEqual(len(requests), 1)
        payload = json.loads(requests[0].content)
        self.assertFalse(payload["store"])
        self.assertTrue(payload["text"]["format"]["strict"])
        self.assertEqual(json.loads(payload["input"]), {
            "message": message, "current_walk_minutes": {},
        })

    async def test_priority_only_preserves_existing_walk_limit(self):
        result = await self.suggest(
            "편의점을 1순위로 올려줘",
            [card("CONVENIENCE_STORE", first_priority=True)],
            saved={"CONVENIENCE_STORE": 5},
        )
        self.assertEqual(result.cards[0].minutes, 5)
        self.assertTrue(result.cards[0].firstPriority)

    async def test_explicit_update_wins_over_saved_limit(self):
        result = await self.suggest(
            "편의점 도보 10분으로 바꿔줘",
            [card("CONVENIENCE_STORE", 10)],
            saved={"CONVENIENCE_STORE": 5},
        )
        self.assertEqual(result.cards[0].minutes, 10)

    async def test_removed_card_discards_stale_values(self):
        result = await self.suggest(
            "공원 카드 빼줘",
            [card("PARK", 10, action="REMOVE", running=True, first_priority=True)],
            saved={"PARK": 10},
        )
        self.assertEqual(result.cards[0].model_dump(), card("PARK", action="REMOVE"))

    async def test_invalid_cards_are_rejected(self):
        cases = {
            "unknown card": [card("OTHER")],
            "duplicate card": [card("PARK"), card("PARK")],
            "zero minutes": [card("GYM", 0)],
            "boolean minutes": [card("PC_BANG", True)],
        }
        for name, cards in cases.items():
            with self.subTest(name=name), self.assertRaises(CoordinationError) as raised:
                await self.suggest("가까운 시설을 찾고 싶어요", cards)
            self.assertEqual(raised.exception.code, "LLM_SCHEMA_INVALID")

    async def test_incomplete_reply_and_provider_errors_are_distinct(self):
        for status, completion, code, retryable in (
            (200, "incomplete", "LLM_SCHEMA_INVALID", False),
            (401, "failed", "LLM_UNAVAILABLE", False),
            (429, "failed", "LLM_UNAVAILABLE", True),
        ):
            with self.subTest(status=status), self.assertRaises(CoordinationError) as raised:
                await interpret_preferences(
                    "편의점 도보 5분", api_key="fixture",
                    transport=model_transport({"cards": [], "memo": None}, status=status, completion=completion),
                )
            self.assertEqual(raised.exception.code, code)
            self.assertEqual(raised.exception.retryable, retryable)


class PreferenceRouteTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        app = FastAPI()

        @app.exception_handler(CoordinationError)
        async def coordination_error(request: Request, error: CoordinationError):
            return JSONResponse({"error_code": error.code}, status_code=error.status)

        token = "fixture-token-restricted-to-tests-only"
        app.include_router(create_preference_router(token))
        self.headers = {"Authorization": f"Bearer {token}"}
        self.path = "/internal/ai/v1/journey/preferences"
        self.client = await self.enterAsyncContext(httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://fixture",
        ))
        self.agent = AsyncMock(return_value=PreferenceSuggestion.model_validate({
            "cards": [card("CONVENIENCE_STORE", 5)], "memo": None,
        }))
        self.enterContext(patch("journey_agent.preference_routes.interpret_preferences", self.agent))

    async def test_invalid_token_and_body_do_not_call_agent(self):
        denied = await self.client.post(self.path, json={"message": "편의점 도보 5분"})
        invalid = await self.client.post(
            self.path, headers=self.headers,
            json={"message": "편의점 도보 5분", "current_walk_minutes": {"PARK": 0}},
        )
        self.assertEqual(denied.status_code, 401)
        self.assertEqual(invalid.status_code, 422)
        self.agent.assert_not_awaited()

    async def test_valid_request_returns_existing_card_contract(self):
        reply = await self.client.post(
            self.path, headers=self.headers,
            json={"message": "편의점 도보 5분", "current_walk_minutes": {"PARK": 10}},
        )
        self.assertEqual(reply.status_code, 200)
        self.assertEqual(reply.json(), {"cards": [card("CONVENIENCE_STORE", 5)], "memo": None})
        self.assertEqual(self.agent.await_args.args, ("편의점 도보 5분",))
        self.assertEqual(self.agent.await_args.kwargs["current_walk_minutes"], {"PARK": 10})


if __name__ == "__main__":
    unittest.main()
