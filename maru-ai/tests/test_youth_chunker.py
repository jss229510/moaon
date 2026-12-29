import json
import sys
import tempfile
from pathlib import Path

import pytest

from policy_agent import youth_chunker as yc


def policy(number="000123", **extra):
    return dict({"plcyNo": number, "plcyNm": "청년월세 지원", "plcySprtCn": "월세 일부 지원"}, **extra)


def test_same_name_distinct_policy_ids():
    a, b = yc.convert([policy(), policy("000124")])
    assert a["policy_id"] == "youth-000123"
    assert a["source_url"].endswith("plcyNo=000123")
    assert a["chunk_id"] != b["chunk_id"]
    assert yc.convert([policy(), policy("000124")], "000124") == [b]


def test_preserve_context_and_source():
    row = policy(sprvsnInstCdNm="춘천시", zipCd="00123, 00456", sprtTrgtMinAge="0",
                 sprtTrgtMaxAge="0", sprtTrgtAgeLmtYn="Y", earnEtcCn="  소득 기준은 공고 확인\r\n")
    c = yc.build_chunks(row)[1]
    assert c["quote"] == row["earnEtcCn"]
    assert c["age_max_raw"] == "0" and c["age_limit_raw"] == "Y"
    assert c["region_codes"] == ["00123", "00456"]
    assert yc.make_text(c) == "청년월세 지원\n춘천시\n소득 조건\n소득 기준은 공고 확인"


def test_no_repeated_summary_or_mislabelled_period():
    row = policy(plcyExplnCn=" 월세 일부 지원 ", bizPrdEtcCn="상시", bizPrdEndYmd="20261231")
    assert [c["type"] for c in yc.build_chunks(row)] == ["benefit"]


def test_separate_fields_even_when_wording_matches():
    row = policy(earnEtcCn="공고문 참고", ptcpPrpTrgtCn="공고문 참고",
                 sbmsnDcmntCn="공고문 참고", aplyYmd="20260101 ~ 20260201")
    result = yc.build_chunks(row)
    assert [c["label"] for c in result] == ["지원 내용", "소득 조건", "참여 제한", "제출 서류", "신청 기간"]
    assert len(set(c["chunk_id"] for c in result)) == 5


@pytest.mark.parametrize(("value", "status"), [
    (None, "missing"), ("  ", "missing"), ("-", "missing"),
    ("별도 문의", "reference"), ("모집 공고문 참조", "reference"),
    ("해당 없음", "explicit_none"), ("신청서, 기타 서류는 공고문 참조", "text"),
])
def test_document_status(value, status):
    chunks = yc.build_chunks(policy(sbmsnDcmntCn=value))
    assert {c["document_status"] for c in chunks} == {status}
    assert [c["quote"] for c in chunks if c["type"] == "documents"] == (
        [] if status == "missing" else [value]
    )


@pytest.mark.parametrize("raw", ["가" * 700, "가" * 701, "조건 123\r\n" * 300, "나" * 2300])
def test_long_fields_cover_original(raw):
    chunks = yc.build_chunks(policy(plcySprtCn=raw))
    end = 0
    for c in chunks:
        assert c["quote"] == raw[c["start"]:c["end"]]
        assert 0 < len(c["quote"]) <= yc.SIZE
        assert c["start"] <= end < c["end"]
        end = c["end"]
    assert end == len(raw)


def test_ids_repeat_and_change_with_text():
    first = yc.build_chunks(policy())[0]["chunk_id"]
    assert yc.build_chunks(policy())[0]["chunk_id"] == first
    assert yc.build_chunks(policy(plcySprtCn="다른 내용"))[0]["chunk_id"] != first


@pytest.mark.parametrize("rows", [
    [], {}, [None], [policy(), policy()], [policy(" 1")],
    [policy(plcyNm="")], [policy(plcySprtCn=None)], [policy(earnEtcCn={"bad": 1})],
])
def test_invalid_source(rows):
    with pytest.raises(ValueError):
        yc.convert(rows)


def test_missing_id():
    with pytest.raises(ValueError):
        yc.convert([policy()], "9")


def test_preview_save_and_verify(monkeypatch):
    with tempfile.TemporaryDirectory(dir=Path.cwd()) as folder:
        src, dest = Path(folder) / "source.json", Path(folder) / "chunks/out.json"
        src.write_text(json.dumps([policy(), policy("2")]), encoding="utf-8-sig")
        monkeypatch.setattr(yc, "SOURCE", src)
        monkeypatch.setattr(yc, "OUTPUT", dest)
        monkeypatch.setattr(sys, "argv", ["youth_chunker", "--policy-id", "youth-000123"])
        yc.main()
        assert not dest.exists()
        monkeypatch.setattr(sys, "argv", ["youth_chunker", "--save"])
        yc.main()
        assert len(yc.read(dest)) == 2
        monkeypatch.setattr(sys, "argv", ["youth_chunker", "--verify"])
        yc.main()
        dest.write_text("[]", encoding="utf-8")
        with pytest.raises(SystemExit) as error:
            yc.main()
        assert error.value.code != 0


def test_partial_save_blocked(monkeypatch):
    monkeypatch.setattr(sys, "argv", ["youth_chunker", "--policy-id", "2", "--save"])
    with pytest.raises(SystemExit) as error:
        yc.main()
    assert error.value.code != 0
