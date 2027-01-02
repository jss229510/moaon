from types import SimpleNamespace
from uuid import uuid4

import httpx
import pytest
from fastapi.testclient import TestClient

from app.main import create_app
from app.orchestration.gateway import SpringGateway

PATH = "/internal/ai/v1/contract-files"
FILE = str(uuid4()) + ".pdf"
TOKEN = "t" * 40
HEADERS = {"Authorization": "Bearer " + TOKEN, "X-Authenticated-User": "alice",
           "X-User-Authorization": "Bearer session"}


def chat(handler):
    gateway = SpringGateway("http://127.0.0.1", transport=httpx.MockTransport(handler))
    service = SimpleNamespace(gateway=gateway, agents=SimpleNamespace(testing=True))
    return TestClient(create_app(orchestrator=service, service_token=TOKEN, testing=True))


@pytest.mark.parametrize("code", ["LEASE_CONTRACT", "BUILDING_REGISTER", "REAL_ESTATE_REGISTER"])
def test_document_chat_reads_only_the_requested_report(code):
    calls = []

    def spring(request):
        assert request.method == "GET" and request.headers["authorization"] == "Bearer session"
        calls.append(request.url.path)
        if request.url.path == "/api/users/me":
            return httpx.Response(200, json={"userId": "alice"})
        assert request.url.params.get_list("exclude") == ["보증금", "월세"]
        assert request.url.params["source"] == "risk"
        return httpx.Response(200, json=dict(source="OCR_AGENT", documentTypeCode=code,
            warnings=[], findings=[{"level":"UNKNOWN"}], checks=["추가 확인"], partial=False,
            fields={"secret":"hidden"}))

    with chat(spring) as client:
        reply = client.get(PATH + "/" + FILE + "/analysis", headers=HEADERS,
                           params={"source":"risk", "exclude":["보증금", "월세"]})
        assert reply.status_code == 200 and reply.headers["cache-control"] == "no-store"
        assert reply.json()["findings"] == [{"level":"UNKNOWN"}] and "hidden" not in reply.text
        assert calls == ["/api/users/me", "/api/my/contract-files/" + FILE + "/analysis"]


def test_chat_mixed_tax_and_file_projection():
    def spring(request):
        path = request.url.path
        if path == "/api/users/me":
            return httpx.Response(200, json={"userId":"alice"})
        if path.endswith("/checklist-status"):
            return httpx.Response(200, json={"items":{"tax":"MANUAL"},
                "taxParts":{"nationalTax":"VERIFIED", "localTax":"MANUAL"}})
        assert path == "/api/my/contract-files"
        return httpx.Response(200, json=[dict(fileId=FILE, originalName="서류.pdf", fields={"raw":"hidden"},
            observations=["hidden"], progress=dict(documentTypeCode="RESIDENT_REGISTRATION", ocrStatus="COMPLETED",
                classificationStatus="COMPLETED", detailedAnalysisAllowed=False))])

    with chat(spring) as client:
        assert client.get(PATH + "/checklist-status", headers=HEADERS).json()["taxParts"] == {
            "nationalTax":"VERIFIED", "localTax":"MANUAL"}
        reply = client.get(PATH, headers=HEADERS)
        assert "hidden" not in reply.text and reply.json()[0]["progress"]["documentTypeCode"] == "RESIDENT_REGISTRATION"


def test_chat_rejects_foreign_identity_and_bad_paths():
    def spring(request):
        assert request.url.path == "/api/users/me"
        return httpx.Response(200, json={"userId":"bob"})

    with chat(spring) as client:
        assert client.get(PATH).status_code == 401
        assert client.get(PATH, headers=HEADERS).status_code == 403
        assert client.get(PATH + "/bad/analysis", headers=HEADERS).status_code == 422
        assert client.get(PATH + "/" + FILE + "/analysis?source=bad", headers=HEADERS).status_code == 422
