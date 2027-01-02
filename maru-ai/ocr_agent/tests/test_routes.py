"""공용 인증 → 단건 조회 → 기존 변환·작업 → 단건 권한 재검사. 실제 네트워크는 사용하지 않는다."""
import time
from unittest.mock import Mock
from uuid import uuid4

import httpx
import pytest
from fastapi.testclient import TestClient

from app import main
from ocr_agent.routes import create_ocr_router
from ocr_agent.inference import LeaseInferenceClient
from ocr_agent.lease_prompt import RULES

TOKEN = "s" * 40
HEADERS = {"Authorization": "Bearer " + TOKEN, "X-Authenticated-User": "owner",
           "X-User-Authorization": "Bearer user-test"}
FILE = str(uuid4()) + ".pdf"
PATH = "/internal/ai/v1/ocr/" + FILE + "/risk-jobs/"


@pytest.mark.parametrize("item,code,rule,word", [
    ("2", "LEASE_CONTRACT", "CONTRACT_001", "노후 보일러 교체비는 임차인이 부담한다."),
    ("registry", "REAL_ESTATE_REGISTER", "REGISTRY_001", "근저당권설정"),
    ("building", "BUILDING_REGISTER", "BUILDING_001", "위반건축물"),
])
def test_submit_and_poll(monkeypatch, item, code, rule, word):
    monkeypatch.setenv("MARU_SPRING_ORIGIN", "http://127.0.0.1:8080")
    upload = dict(fileId=FILE, contentType="application/pdf", size=823,
                  verification={"confirmed": True},
                  progress=dict(stage="CONTRACT" if item == "2" else "PRE_CONTRACT", itemId=item,
                                documentTypeCode=code, ocrStatus="COMPLETED",
                                classificationStatus="COMPLETED", detailedAnalysisAllowed=True))
    owner = "owner"
    def spring(request):
        assert request.headers["Authorization"] == "Bearer user-test"
        assert request.url.path == "/api/my/contract-files/" + FILE + "/risk-input"
        data = upload.copy()
        if request.url.params["evidence"] == "true":
            if item == "2":
                data["fields"] = {"specialClauses": word}
            else:
                data["observations"] = [{"page": 2, "line": 1, "text": word}]
        return httpx.Response(200, json={"owner": owner, "upload": data})

    def model(request):
        assert FILE not in request.content.decode() and "user-test" not in request.content.decode()
        source = "L11" if item == "2" else RULES[code][rule]["reference_pool"][0]
        return httpx.Response(200, json={"findings": [dict(rule_id=rule, subject_ref="E1", level="HIGH_RISK",
            evidence_refs=["E1"], reference_ids=[source], missing_facts=[])]})
    predict = Mock(side_effect=model)
    client = LeaseInferenceClient("http://127.0.0.1:19123", TOKEN, transport=httpx.MockTransport(predict))
    monkeypatch.setattr(main, "create_ocr_router", lambda dep: create_ocr_router(
        dep, client=client, transport=httpx.MockTransport(spring)))
    with TestClient(main.create_app(service_token=TOKEN)) as test:
        url = PATH + str(uuid4())
        assert test.post(url).status_code == 401
        owner = "different"
        assert test.post(url, headers=HEADERS).status_code == 403
        owner = "owner"
        submit = test.post(url, headers=HEADERS)
        assert submit.status_code == 202, submit.text
        assert submit.json()["status"] == "PROCESSING"
        job = PATH + submit.json()["job_id"]
        for _ in range(30):
            reply = test.get(job, headers=HEADERS)
            assert reply.status_code == 200, reply.text
            if reply.json()["status"] != "PROCESSING":
                break
            time.sleep(0.01)
        assert reply.json()["status"] == "COMPLETED", reply.text
        assert reply.json()["result"]["warnings"]
        finding = reply.json()["result"]["findings"][0]
        assert finding["level"] == "HIGH_RISK" and not reply.json()["result"]["partial"]
        if finding["ruleId"].startswith("CONTRACT"):
            assert finding["end"] > finding["start"] >= 0 and finding["suggestion"]
        else:
            assert finding["page"] >= 1 and finding["line"] >= 1
        assert test.post(url, headers=HEADERS).json()["job_id"] == submit.json()["job_id"]
        assert predict.call_count == 1
        owner = "different"
        assert test.get(job, headers={**HEADERS, "X-Authenticated-User": owner}).status_code == 404
        owner = "owner"
        upload["verification"]["confirmed"] = False
        assert test.get(job, headers=HEADERS).status_code == 404
        assert test.post(url, headers=HEADERS).status_code == 404
