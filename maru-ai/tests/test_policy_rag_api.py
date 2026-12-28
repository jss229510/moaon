"""Authenticated policy RAG boundaries with synthetic data and no external I/O."""
import asyncio
import os
import threading
from unittest.mock import AsyncMock, patch

import httpx
import pytest
from fastapi.testclient import TestClient

from app.main import create_app
from app.orchestration.errors import CoordinationError


TOKEN = "synthetic-rag-" + "x" * 32
HEADERS = {"Authorization": "Bearer " + TOKEN, "X-Authenticated-User": "alice",
           "X-User-Authorization": "Bearer synthetic-user"}
ANSWER = dict(status="ok", pan_id="123", file_name="sample.pdf", intent="documents", preview=False,
              sources=[dict(id=1, type="documents", page=2, quote="재학증명서를 제출합니다.", table=False)],
              claims=[dict(source_id=1, sentence="재학증명서가 필요합니다.")],
              missing_fields=[], message="원문 확인 필요")


@pytest.fixture
def rig(monkeypatch):
    monkeypatch.setenv("MARU_SPRING_ORIGIN", "http://localhost:8080")
    monkeypatch.setenv("MARU_ELASTIC_PASSWORD", "private-fixture")
    with patch("app.main.SpringGateway.authorize", new_callable=AsyncMock) as authorize, \
            patch("policy_agent.rag_service.answer_policy_question", return_value=ANSWER) as rag, \
            patch.object(httpx.HTTPTransport, "handle_request", side_effect=AssertionError("Real HTTP blocked")), \
            TestClient(create_app(service_token=TOKEN)) as client:
        yield client, authorize, rag


def send(client, body=None, headers=None):
    return client.post("/internal/ai/v1/policies/questions", headers=headers or HEADERS,
                       json=body if body is not None else {"pan_id": "123", "question": "서류는?"})


def test_authenticated_result_and_credentials_stay_server_side(rig):
    client, authorize, rag = rig
    response = send(client)
    assert response.status_code == 200 and response.json() == ANSWER
    assert "private-fixture" not in response.text
    authorize.assert_awaited_once()
    rag.assert_called_once_with("123", "서류는?", es_password="private-fixture")


@pytest.mark.parametrize("headers", [
    {"Authorization": "Bearer wrong", "X-Authenticated-User": "alice"},
    {"Authorization": "Bearer " + TOKEN},
])
def test_invalid_service_or_owner_never_calls_rag(rig, headers):
    client, _, rag = rig
    assert send(client, headers=headers).status_code == 401
    rag.assert_not_called()


def test_rejected_user_never_calls_rag(rig):
    client, authorize, rag = rig
    authorize.side_effect = CoordinationError("USER_AUTH_REJECTED", 401)
    assert send(client).status_code == 401
    rag.assert_not_called()


@pytest.mark.parametrize("body", [
    {"pan_id": "../123", "question": "서류는?"},
    {"pan_id": "１２３", "question": "서류는?"},
    {"pan_id": "123", "question": " "},
    {"pan_id": "123", "question": "a" * 501},
    {"pan_id": "123", "question": "서류는?", "es_password": "private-fixture"},
])
def test_invalid_request_is_sanitized_before_work(rig, body):
    client, _, rag = rig
    response = send(client, body)
    assert response.status_code == 422 and "private-fixture" not in response.text
    rag.assert_not_called()


def test_missing_configuration_never_calls_rag(rig, monkeypatch):
    client, _, rag = rig
    monkeypatch.delenv("MARU_ELASTIC_PASSWORD")
    assert send(client).status_code == 503
    rag.assert_not_called()


@pytest.mark.parametrize("error,status,code", [
    (httpx.ReadTimeout("private-fixture"), 504, "AGENT_TIMEOUT"),
    (httpx.ConnectError("private-fixture"), 503, "UPSTREAM_UNAVAILABLE"),
    (FileNotFoundError("private-fixture"), 503, "AGENT_UNAVAILABLE"),
    (RuntimeError("private-fixture"), 502, "AGENT_FAILED"),
])
def test_upstream_failure_never_leaks_details(rig, error, status, code):
    client, _, rag = rig
    rag.side_effect = error
    response = send(client)
    assert response.status_code == status and response.json()["error_code"] == code
    assert "private-fixture" not in response.text


@pytest.mark.parametrize("changes", [
    {"pan_id": "999"},
    {"claims": [{"source_id": 99, "sentence": "unsupported"}]},
    {"claims": []},
    {"sources": ANSWER["sources"] * 2},
])
def test_invalid_agent_output_is_rejected(rig, changes):
    client, _, rag = rig
    rag.return_value = ANSWER | changes
    assert send(client).status_code == 502


@pytest.mark.parametrize("status,missing", [("empty", []), ("needs_input", ["applicant_group"])])
def test_empty_and_missing_input_are_not_errors(rig, status, missing):
    client, _, rag = rig
    rag.return_value = ANSWER | {"status": status, "claims": [], "missing_fields": missing}
    response = send(client)
    assert response.status_code == 200 and response.json()["status"] == status


def test_same_user_is_busy_while_worker_runs(rig):
    client, _, rag = rig
    started, release = threading.Event(), threading.Event()

    def slow(*args, **kwargs):
        started.set()
        assert release.wait(5)
        return ANSWER

    async def exercise():
        first = asyncio.create_task(asyncio.to_thread(send, client))
        try:
            assert await asyncio.to_thread(started.wait, 5)
            assert (await asyncio.to_thread(send, client)).status_code == 409
        finally:
            release.set()
        assert (await first).status_code == 200

    rag.side_effect = slow
    asyncio.run(exercise())
