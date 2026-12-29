"""공고별 답변 분리, 근거 확인, 모델 실패 시 원문 유지. 실제 네트워크는 사용하지 않는다."""
import json

import httpx
import pytest

from policy_agent import policy_answer as pa


def fixture(pan="123", page=4):
    item = dict(id=f"lh-{pan}-10-테스트", title="시험용 행복주택", evidence=[],
                checks=["희망 지역 서울특별시 노원구 기준으로 찾았어요.", "비공개 조건"])
    source = dict(id=1, page=page, quote="부모와 본인의 월평균소득 합계가 기준의 100퍼센트 이하",
                  type="eligibility", matches=[{"label": "소득"}])
    entry = dict(pan_id=pan, status="matched",
                 result=dict(pan_id=pan, sources=[source], missing=[]))
    return item, entry


def valid(request):
    payload = json.loads(request.content)
    assert request.url.path == "/api/chat" and "authorization" not in request.headers
    assert payload["model"] == pa.MODEL and not payload["think"]
    assert "노원구" not in str(payload) and "비공개" not in str(payload)
    draft = {"tips": [{"source_id": 1, "sentence": "부모와 본인의 소득 합산 여부를 확인해 보세요."}]}
    return httpx.Response(200, json={"message": {"content": json.dumps(draft)}})


def test_same_number_different_notices():
    a, first = fixture("123", 4)
    b, second = fixture("456", 6)
    bundle = {"sample": True, "scope": "student",
              "recommendations": {"status": "ok", "data": {"policies": [a, b]}},
              "lh_evidence": {a["id"]: first, b["id"]: second}}
    answers = pa.answer_bundle(bundle, transport=httpx.MockTransport(valid))["answers"]
    assert [x["tips"][0]["page"] for x in answers] == [4, 6]
    assert all(x["eligibility"] == "needs_check" for x in answers)
    assert answers[0]["reasons"] == a["checks"][:1]


@pytest.mark.parametrize("ref,sentence", [
    (99, "월평균소득을 확인해 보세요."),
    (1, "소득 기준은 130퍼센트인지 확인해 보세요."),
    (1, "소득 기준과 자동차 가격을 확인해 보세요."),
    (1, "소득 기준을 충족하므로 신청 가능합니다."),
    (1, "주민등록표등본을 확인해 보세요."),
])
def test_reject_bad_tips(ref, sentence):
    _, entry = fixture()
    draft = pa.Draft(tips=[pa.Tip(source_id=ref, sentence=sentence)])
    assert pa.checked_tips(draft, entry["result"]["sources"]) == []


@pytest.mark.parametrize("reply", [
    httpx.Response(503), httpx.Response(200, json={"message": {"content": "oops"}}),
    httpx.Response(200, json={"done_reason": "length"}),
])
def test_failed_model_preserves_original(reply):
    item, entry = fixture()
    entry.update(status="partial")
    entry["result"]["missing"] = ["혼인"]
    answer = pa.explain(item, entry, transport=httpx.MockTransport(lambda req: reply))
    assert answer["generation"] == "unavailable" and not answer["tips"]
    assert answer["missing"] == ["혼인"] and "100퍼센트" in answer["sources"][0]["quote"]


def test_no_model_without_verified_sources(monkeypatch):
    monkeypatch.setattr(pa, "ask_qwen", lambda *a, **k: pytest.fail("모델 호출 금지"))
    item, entry = fixture()
    assert pa.explain(item, entry, use_model=False)["sources"]
    assert pa.explain(item, {"status": "not_indexed"})["generation"] == "skipped"
    assert pa.explain(item | {"id": "youth-123"}, entry)["retrieval"] == "not_applicable"
    entry["result"]["pan_id"] = "999"
    assert pa.explain(item, entry)["retrieval"] == "mismatch"


def test_no_recommendations():
    result = pa.answer_bundle({"recommendations": {"status": "needs_input", "missing_fields": ["targetRegions"]},
                               "lh_evidence": {}, "sample": False, "scope": "common"})
    assert result["answers"] == [] and result["missing_fields"] == ["targetRegions"]
