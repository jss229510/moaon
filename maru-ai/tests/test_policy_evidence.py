"""개인 계정, 서버, 공고 파일 없이 추천 결과와 검색 연결을 확인한다."""
from copy import deepcopy
from unittest.mock import Mock

import httpx
import pytest

from policy_agent import policy_evidence as pe


def result(*ids):
    return {"status": "ok", "data": {"policies": [
        {"id": key, "eligibility": "needs_check"} for key in ids
    ]}}


@pytest.mark.parametrize("key,expected", [
    ("lh-2015122300021185-10-원주태장8-추가 3차", "2015122300021185"),
    ("lh-2015122300021142--서울공릉", "2015122300021142"),
    ("lh-123", "123"), ("youth-123", None), ("lh-xx-10-공고 123", None),
])
def test_pan(key, expected):
    assert pe.pan_from_id(key) == expected


def test_preserves_order_and_uses_one_lookup_per_notice(monkeypatch):
    raw = result("youth-1", "lh-12-10-첫 공고", "lh-13-10-다른 공고", "lh-12-10-제목 변경")
    original = deepcopy(raw)
    count = Mock(return_value=2)
    monkeypatch.setattr(pe.pdf_index, "count", count)
    search = Mock(side_effect=lambda c, pan, topics: {
        "pan_id": pan, "sources": [{"page": 1, "quote": pan}], "missing": []})
    monkeypatch.setattr(pe.dual, "retrieve", search)
    bundle = pe.attach(raw, client=object())
    assert raw == original == bundle["recommendations"]
    assert search.call_count == count.call_count == 2
    assert all(call.args[2] == pe.COMMON for call in search.call_args_list)
    assert "youth-1" not in bundle["lh_evidence"]
    for entry in bundle["lh_evidence"].values():
        assert entry["status"] == "matched"
        assert entry["pan_id"] == entry["result"]["sources"][0]["quote"]


def test_explicit_student_and_missing_index(monkeypatch):
    monkeypatch.setattr(pe.pdf_index, "count", Mock(side_effect=[0, 10]))
    search = Mock(return_value={"pan_id": "2", "sources": [{"page": 4}], "missing": ["학적"]})
    monkeypatch.setattr(pe.dual, "retrieve", search)
    output = pe.attach(result("lh-1", "lh-2"), client=object(), student=True)
    assert output["lh_evidence"]["lh-1"]["status"] == "not_indexed"
    assert output["lh_evidence"]["lh-2"]["status"] == "partial"
    assert len(search.call_args.args[2]) == 10 and search.call_count == 1


def test_errors_and_mismatch_do_not_expose_other_notice(monkeypatch):
    monkeypatch.setattr(pe.pdf_index, "count", Mock(return_value=1))
    monkeypatch.setattr(pe.dual, "retrieve", Mock(side_effect=[
        httpx.ConnectError("private detail"), {"pan_id": "999", "sources": ["wrong document"]}]))
    output = pe.attach(result("lh-1", "lh-2"), client=object())
    assert [r["status"] for r in output["lh_evidence"].values()] == ["error", "mismatch"]
    assert "private detail" not in str(output) and "wrong document" not in str(output)
    assert len(pe.policies(output["recommendations"])) == 2


def test_no_lookup_for_missing_profile_preview_or_malformed_id(monkeypatch):
    monkeypatch.setattr(pe, "lookup", Mock(side_effect=AssertionError))
    for status in ("empty", "needs_input"):
        raw = {"status": status, "data": None}
        assert pe.attach(raw, client=object())["lh_evidence"] == {}
    output = pe.attach(result("lh-1", "lh-unknown", "youth-1"))
    assert output["lh_evidence"] == {
        "lh-1": {"pan_id": "1", "status": "preview"}, "lh-unknown": {"status": "bad_id"}}
