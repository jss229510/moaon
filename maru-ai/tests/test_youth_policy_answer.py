"""실제 공고 및 서버 연결 없이 정책 분리, 근거, 기간, 예외 처리를 검증한다."""
import json
from datetime import date

import httpx
import pytest

from policy_agent import youth_chunker as yc
from policy_agent import youth_policy_answer as ya


TODAY = date(2026, 12, 29)


def rows(number="1", period=None, **values):
    chunks = yc.build_chunks({"plcyNo": number, "plcyNm": "월세 지원 " + number, **values})
    return [dict(c, id=c["chunk_id"], application_period=period,
                 period_chunk_id=f"p{number}" if period else None) for c in chunks]


def run(monkeypatch, sources, payload=None, *, request_log=None, query="월세 지원", **kw):
    monkeypatch.setattr(ya.yr, "search", lambda *args, **kwargs: sources)

    def reply(req):
        if request_log is not None:
            request_log.append(json.loads(req.content))
        if payload is None:
            pytest.fail("예상 밖 모델 호출")
        if payload == "timeout":
            raise httpx.ReadTimeout("timeout", request=req)
        if payload == "server_error":
            return httpx.Response(500, json={"error": "server failed"})
        return httpx.Response(200, json={"message": {"content": json.dumps(payload)}})

    return ya.answer(None, query, today=TODAY, transport=httpx.MockTransport(reply), **kw)


@pytest.mark.parametrize(("raw", "expected"), [
    (None, "기간 미확인"), ("", "기간 미확인"), ("상시", "기간 미확인"),
    ("20260231 ~ 20261231", "기간 미확인"),
    ("20261231 ~ 20261201", "기간 미확인"),
    ("20260330 ~ 20260529", "기재된 신청 기간 종료"),
    ("20261229 ~ 20261229", "기재된 신청 기간 내"),
    ("20270101 ~ 20271231", "신청 예정 기간 있음"),
    (r"20260101 ~ 20261231\N20270101 ~ 20271231", "기재된 신청 기간 내"),
])
def test_period(raw, expected):
    assert ya.period_status(raw, TODAY) == expected


def test_policy_isolation_and_redaction(monkeypatch):
    a = rows("1", "20260330 ~ 20260529", plcySprtCn="월세 최대 24개월")
    b = rows("2", plcySprtCn="월세 최대 12개월")
    log = []
    result = run(monkeypatch, a + b, {"line_ids": [1], "guide": "월세 지원 기간을 확인하세요."},
                 query="월세 010-1234-5678", request_log=log)
    assert len(log) == 2 and "010-1234-5678" not in str(log)
    assert "12개월" not in str(log[0]) and "24개월" not in str(log[1])
    first, second = result["items"]
    assert first["generation"] == "qwen" and first["status"].endswith("종료")
    assert second["status"] == "기간 미확인"
    assert first["evidence"][0]["quote"] == "월세 최대 24개월"
    assert first["source_url"].endswith("plcyNo=1")


def test_in_period_excludes_unknown_and_closed(monkeypatch):
    data = (rows("1", "20260101 ~ 20260102", plcySprtCn="가") +
            rows("2", plcySprtCn="나") + rows("3", "20260101 ~ 20261231", plcySprtCn="다"))
    result = run(monkeypatch, data, preview=True, in_period=True)
    assert [p["policy_id"] for p in result["items"]] == ["youth-3"]
    assert result["items"][0]["generation"] == "preview"


def test_dedupe_income_preserve_exception(monkeypatch):
    income = "소득 기준 60% 이하"
    data = rows(earnEtcCn=income, addAplyQlfcCndCn="◎ " + income + " (자세한 내용 FAQ)\n소득 미고려 예외")
    item, = run(monkeypatch, data, {"line_ids": [1, 3], "guide": "소득 기준을 확인하세요."},
                query="소득 기준", kind="eligibility")["items"]
    assert item["selected"] == [3, 2]
    assert item["guide_ids"] == [3]
    assert item["evidence"][2]["quote"] == income


def test_documents_restore_overlap_and_conflicting_label(monkeypatch):
    raw = "제출 서류\n" + "가" * 810 + "\n혼인한 경우 필수(선택)"
    data = rows(sbmsnDcmntCn=raw)
    assert len(data) > 1
    monkeypatch.setattr(ya.yr, "hits", lambda *args, **kwargs: data[::-1])
    item, = run(monkeypatch, data[:1], {"line_ids": [1], "guide": ""}, kind="documents")["items"]
    assert "\n".join(line["quote"] for line in item["evidence"]) == raw
    assert item["selected"] == [1, 2, 3]
    assert "필수와 선택" in item["warnings"][0]


def test_bad_overlap():
    data = rows(sbmsnDcmntCn="가" * 900)
    data[1]["quote"] = "다른 내용"
    with pytest.raises(ValueError, match="겹침"):
        ya.make_lines(data)


@pytest.mark.parametrize("guide", [
    "월세 90만원을 확인하세요.", "무주택 여부를 확인하세요.", "지원 가능합니다.", "월세 필수 여부를 확인하세요."
])
def test_reject_unsupported_guide(monkeypatch, guide):
    item, = run(monkeypatch, rows(plcySprtCn="월세 지원"), {"line_ids": [1], "guide": guide})["items"]
    assert item["generation"] == "qwen_selection" and not item["guide"]


@pytest.mark.parametrize("ids", [[], [0], [2], [True], ["1"]])
def test_bad_citation_falls_back(monkeypatch, ids):
    item, = run(monkeypatch, rows(plcySprtCn="월세"), {"line_ids": ids, "guide": "월세를 확인하세요."})["items"]
    assert item["generation"] == "fallback" and item["selected"] == [1]


def test_timeout_once(monkeypatch):
    log = []
    result = run(monkeypatch, rows("1", plcySprtCn="가") + rows("2", plcySprtCn="나"),
                 "timeout", request_log=log)
    assert len(log) == 1
    assert [p["generation"] for p in result["items"]] == ["fallback", "fallback"]


def test_missing_docs_no_model(monkeypatch):
    result = run(monkeypatch, [], kind="documents")
    assert result["items"] == [] and "없다는 뜻은 아닙니다" in result["notice"]


@pytest.mark.parametrize("payload", [
    "server_error", "timeout", {"line_ids": [2, 4], "guide": "월세 대출 한도를 확인하세요."},
])
def test_loan_limit_body_survives_heading_selection_and_model_errors(monkeypatch, payload):
    raw = "□ 대출금리\n월세금 연 1%\n※ 추가 조건\n□ 대출한도\n월세금 최대 100만원\n□ 대출기간\n12개월"
    log = []
    item, = run(monkeypatch, rows(plcySprtCn=raw), payload, kind="benefit", request_log=log)["items"]
    assert log[0]["options"]["num_ctx"] == 4096
    assert item["selected"] == ([2, 4, 5] if isinstance(payload, dict) else [1, 2, 3, 4, 5])
    line = item["evidence"][4]
    assert raw[line["start"]:line["end"]] == line["quote"] == "월세금 최대 100만원"
    if payload == "server_error":
        assert item["fallback_reason"] == "Ollama HTTP 500" and not item["guide"]


def test_no_detail_across_unretrieved_text_or_unrelated_contract():
    heading, = rows(plcySprtCn="□ 대출한도")
    body, = rows(plcySprtCn="전세금 최대 100만원")
    gap = dict(body, start=100, end=100 + len(body["quote"]))
    lines = ya.make_lines([heading, gap])
    assert ya.include_details(lines, [1], None) == [1]
    lines = ya.make_lines(rows(plcySprtCn="□ 대출한도\n전세금 최대 100만원"))
    assert ya.include_details(lines, [1], []) == [1]
    assert ya.include_details(lines, [1, 2], None) == [1, 2]
