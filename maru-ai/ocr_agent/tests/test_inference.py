"""외부 네트워크와 GPU 없이 변환기, API, 결과 검증, 마루 응답을 함께 검사한다."""
import asyncio
import json
from concurrent.futures import ThreadPoolExecutor
from datetime import date
from threading import Event
from unittest.mock import Mock

import httpx
import pytest
from fastapi.testclient import TestClient

from ocr_agent.api_server import create_app
from ocr_agent.converter import LeaseConversionError, convert_lease
from ocr_agent.inference import InferenceError, LeaseInferenceClient
from ocr_agent.models import Document
from ocr_agent.qwen_runtime import load_predictor
from ocr_agent.risk_analyzer import LEASE_PATH, LeaseRequest, parse_finding
from ocr_agent.service import analyze_confirmed_lease

TOKEN = "a" * 40
ORIGIN = "http://127.0.0.1:19123"
HEADERS = {"Authorization": "Bearer " + TOKEN}
DAY = date(2026, 12, 29)


@pytest.fixture
def upload():
    return {
        "fileId": "private-file", "contentType": "application/pdf", "size": 800,
        "progress": {
            "itemId": "2", "stage": "CONTRACT", "documentTypeCode": "LEASE_CONTRACT",
            "ocrStatus": "COMPLETED", "classificationStatus": "COMPLETED",
            "detailedAnalysisAllowed": True,
        },
        "verification": {"confirmed": True},
        "fields": {
            "specialClauses": "1. 보일러 노후 교체비도 임차인이 전액 부담한다.\n2. 수리비는 임□인이 낸다.",
            "ownerName": "private-name", "depositWon": 20000000,
        },
    }


@pytest.fixture
def converted(upload):
    return convert_lease(upload, document=Document.from_spring(upload), as_of=DAY)


def answer(**changes):
    finding = dict(rule_id="CONTRACT_001", subject_ref="E1", level="HIGH_RISK",
                   evidence_refs=["E1"], reference_ids=["L11"], missing_facts=[])
    return json.dumps({"findings": [{**finding, **changes}]})


def test_converter_to_api_to_maru(upload, converted):
    predict = Mock(side_effect=[answer(), answer(level="UNKNOWN", missing_facts=[2])])
    app = create_app(token=TOKEN, predict=predict)

    async def exercise():
        async with app.router.lifespan_context(app):
            client = LeaseInferenceClient(ORIGIN, TOKEN, transport=httpx.ASGITransport(app=app))
            return await analyze_confirmed_lease(upload, document=Document.from_spring(upload), as_of=DAY, client=client)

    result = asyncio.run(exercise())
    assert [call.args[0] for call in predict.call_args_list] == converted.messages()
    assert "private-" not in str(predict.call_args_list)
    assert "높은 위험" in result.warnings[0] and "묶음 1" in result.warnings[0]
    assert "비용 부담자" in result.checks[0] and "묶음 2" in result.checks[0]
    assert "보일러" not in result.model_dump_json()


def test_missing_or_unconfirmed_clauses_do_not_send(upload):
    transport = Mock()
    client = LeaseInferenceClient(ORIGIN, TOKEN, transport=transport)
    doc = Document.from_spring(upload)
    upload["fields"]["specialClauses"] = None
    result = asyncio.run(analyze_confirmed_lease(upload, document=doc, as_of=DAY, client=client))
    assert result.checks and not result.warnings
    upload["verification"]["confirmed"] = False
    with pytest.raises(LeaseConversionError):
        asyncio.run(analyze_confirmed_lease(upload, document=doc, as_of=DAY, client=client))
    transport.handle_async_request.assert_not_called()


def test_auth_input_and_privacy_checks_before_prediction(converted):
    predict = Mock(return_value=answer())
    data = converted.model_inputs()[0]
    with TestClient(create_app(token=TOKEN, predict=predict)) as api:
        assert api.post(LEASE_PATH, json=data).status_code == 401
        assert api.post(LEASE_PATH, json=data, headers={"Authorization": "Bearer wrong"}).status_code == 401
        assert api.post(LEASE_PATH, content=b"{}", headers=HEADERS).status_code == 415
        assert api.post(LEASE_PATH, json={"x": "a"*33000}, headers=HEADERS).status_code == 413
        for change in [
            {"document_type": "REAL_ESTATE_REGISTER"}, {"stage": "PRE_CONTRACT"},
            {"checks": []}, {"messages": []}, {"lease": {"name": "private-name"}},
            {"as_of": "2026-02-30"}, {"evidence": []}, {"evidence": data["evidence"] * 2},
            {"evidence": [{"ref": "E1", "type": "clause", "text": "전화 010-0000-0000"}]},
        ]:
            reply = api.post(LEASE_PATH, json={**data, **change}, headers=HEADERS)
            assert reply.status_code == 422 and reply.json() == {"detail": "INVALID_LEASE"}
        predict.assert_not_called()
        reply = api.post(LEASE_PATH, json=data, headers=HEADERS)
        assert reply.status_code == 200 and reply.headers["cache-control"] == "no-store"


@pytest.mark.parametrize("bad", [
    answer(level="SAFE"), answer(level="UNKNOWN"), answer(missing_facts=[1]),
    answer(level="UNKNOWN", missing_facts=[4]), answer(level="UNKNOWN", missing_facts=[True]),
    answer(rule_id="REGISTRY_001"), answer(reference_ids=["L42"]), answer(reference_ids=[]),
    answer(evidence_refs=["E2"], subject_ref="E2"), answer(subject_ref="E2"),
    answer(evidence_refs=["E1", "E1"]), answer(explanation="private-name"), "not json",
    '{"findings":[]}', '{"findings":[],' + answer()[1:],
])
def test_model_requires_known_rule_and_local_evidence(converted, bad):
    with pytest.raises(ValueError, match="INVALID_MODEL_OUTPUT"):
        parse_finding(bad, LeaseRequest.model_validate(converted.model_inputs()[0]))


def test_prediction_errors_are_sanitized_and_lock_released(converted):
    predict = Mock(side_effect=[RuntimeError("private-name"), "private-name", OverflowError(), answer()])
    with TestClient(create_app(token=TOKEN, predict=predict)) as api:
        for status in (503, 502, 413, 200):
            result = api.post(LEASE_PATH, json=converted.model_inputs()[0], headers=HEADERS)
            assert result.status_code == status and "private-name" not in result.text


def test_model_loaded_once_and_overlapping_request_rejected(monkeypatch, converted):
    entered, release = Event(), Event()

    def predict(messages):
        entered.set()
        assert release.wait(5)
        return answer()

    load = Mock(return_value=predict)
    monkeypatch.setattr("ocr_agent.qwen_runtime.load_predictor", load)
    monkeypatch.setenv("MOAON_LEASE_API_TOKEN", TOKEN)
    data = converted.model_inputs()[0]
    with TestClient(create_app()) as api, ThreadPoolExecutor(max_workers=1) as worker:
        pending = worker.submit(api.post, LEASE_PATH, json=data, headers=HEADERS)
        try:
            assert entered.wait(5)
            busy = api.post(LEASE_PATH, json=data, headers=HEADERS)
            assert busy.status_code == 503 and busy.json() == {"detail": "MODEL_BUSY"}
        finally:
            release.set()
        assert pending.result(timeout=5).status_code == 200
        assert api.post(LEASE_PATH, json=data, headers=HEADERS).status_code == 200
    load.assert_called_once_with()


@pytest.mark.parametrize("reply,code", [
    (httpx.Response(200, text="private-name"), "INVALID_MODEL_OUTPUT"),
    (httpx.Response(200, json={"findings": []}), "INVALID_MODEL_OUTPUT"),
    (httpx.Response(200, json={"secret": "a"*8200}), "INVALID_MODEL_OUTPUT"),
    (httpx.Response(302, headers={"location": "https://invalid.invalid"}), "MODEL_REQUEST_FAILED"),
    (httpx.Response(401), "MODEL_AUTH_FAILED"), (httpx.Response(503), "MODEL_UNAVAILABLE"),
    (httpx.ReadTimeout("private-name"), "MODEL_TIMEOUT"),
    (httpx.ConnectError("private-name"), "MODEL_UNAVAILABLE"),
])
def test_second_failure_never_produces_partial_success(converted, reply, code):
    handler = Mock(side_effect=[httpx.Response(200, json=json.loads(answer())), reply])
    client = LeaseInferenceClient(ORIGIN, TOKEN, transport=httpx.MockTransport(handler))
    with pytest.raises(InferenceError) as caught:
        asyncio.run(client.analyze(converted))
    assert str(caught.value) == code and handler.call_count == 2


def test_no_public_origin_or_missing_credential_or_unassigned_gpu(monkeypatch):
    with pytest.raises(ValueError):
        LeaseInferenceClient("http://example.com:1234", TOKEN)
    with pytest.raises(ValueError):
        create_app(token="")
    monkeypatch.delenv("CUDA_VISIBLE_DEVICES", raising=False)
    with pytest.raises(RuntimeError, match="MIG"):
        load_predictor()
