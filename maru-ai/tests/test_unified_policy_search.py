"""서버나 실제 회원 정보 없이 검색 경계와 계약 유형을 검증한다."""
import json
from datetime import date
from unittest.mock import Mock

import httpx
import pytest

from app.orchestration.models import Property
from policy_agent import unified_policy_search as u
from policy_agent import youth_chunker as yc
from policy_agent import youth_policy_answer as ya


MONTH = "연․월세 대출이자 3.5% 지원"
LEASE = "주택전세자금 대출이율 1.5% 지원"
NUMBER = "20260421005400212800"


def chunks(text, number=NUMBER):
    values = yc.build_chunks(dict(plcyNo=number, plcyNm="주택전세 연월세 지원", plcySprtCn=text))
    return [dict(row, id=row["chunk_id"], application_period="20260109 ~ 20261231",
                 period_chunk_id="period") for row in values]


def mixed(monkeypatch, question, *, text=MONTH + "\n" + LEASE, chosen=1, preview=False):
    monkeypatch.setattr(ya.yr, "search", Mock(return_value=chunks(text)))
    model = Mock(return_value=ya.Draft(line_ids=[chosen], guide="대출 관련 내용을 확인하세요."))
    if chosen == 0:
        model.side_effect = httpx.ReadTimeout("timeout")
    monkeypatch.setattr(ya, "ask_qwen", model)
    data = ya.answer(None, question, kind="benefit", in_period=True, preview=preview,
                     today=date(2026, 12, 29))
    return data["items"][0], model


@pytest.mark.parametrize("question,chosen,expected", [
    ("신혼부부 전세자금 대출이자 지원 정책이 있나요?", 1, 2),
    ("전세 대출이자", 2, 2), ("월세", 2, 1), ("연·월세", 1, 1), ("전세", 0, 2),
])
def test_lease_selection(monkeypatch, question, chosen, expected):
    item, model = mixed(monkeypatch, question, chosen=chosen)
    assert [s["id"] for s in model.call_args.args[2]] == [expected]
    assert item["selected"] == [expected]
    if chosen != expected:
        assert not item["guide"] and item["generation"] == "fallback"
    else:
        assert item["guide_ids"] == [expected]


def test_reverse_order(monkeypatch):
    item, _ = mixed(monkeypatch, "전세", text=LEASE + "\n" + MONTH, chosen=2)
    assert item["selected"] == [1]


def test_no_other_lease_substitution(monkeypatch):
    item, model = mixed(monkeypatch, "전세", text=MONTH)
    assert item["selected"] == [] and item["warnings"]
    model.assert_not_called()


@pytest.mark.parametrize("question", ["전월세 비교", "전세와 월세", "전ㆍ월세", "지원 내용"])
def test_comparison(monkeypatch, question):
    _, model = mixed(monkeypatch, question)
    assert len(model.call_args.args[2]) == 2


def test_preview_preserves_both(monkeypatch):
    item, model = mixed(monkeypatch, "전세", preview=True)
    assert item["selected"] == [1, 2]
    model.assert_not_called()


def test_focus_and_documents():
    lines = ya.make_lines(chunks(MONTH + "\n" + LEASE))
    assert ya.lease_evidence(lines, "대출이자", "benefit", "전세") == [2]
    assert ya.lease_evidence(lines, "월세", "documents", "") is None
    assert ya.lease_evidence(lines, "전세", "eligibility", "") is None


@pytest.fixture
def plan():
    result, user = u.sample()
    return result, u.profile_router.Facts(age=user.age_years)


def test_plan_only(plan, monkeypatch):
    monkeypatch.setattr(ya, "answer", lambda *a, **kw: pytest.fail("unexpected youth lookup"))
    monkeypatch.setattr(u.profile_router, "route", lambda *a, **kw: pytest.fail("unexpected LH lookup"))
    data = u.unified(*plan, sample=True)
    assert {i["source"] for i in data["items"]} == {"lh", "youth"}
    assert data["groups"][0]["group"] == "youth"
    assert [i["policy"] for i in data["items"]] == plan[0]["data"]["policies"]
    json.dumps(data)


def test_exact_ids_and_no_profile_in_query(plan, monkeypatch, capsys):
    result, facts = plan
    keys = {u.source(p["id"]): p["id"] for p in result["data"]["policies"]}
    lookup = Mock(return_value=chunks(MONTH + "\n" + LEASE, keys["youth"][6:]))
    monkeypatch.setattr(ya.yr, "search", lookup)
    route = Mock(return_value=[dict(id=keys["lh"], pan_id="2015122300021142", retrieval="matched")])
    monkeypatch.setattr(u.profile_router, "route", route)
    data = u.unified(result, facts, client=object(), lease_type="MONTHLY")
    assert all(i["retrieval"] == "matched" for i in data["items"])
    assert lookup.call_args.kwargs["policy_id"] == keys["youth"]
    assert "노원구" not in lookup.call_args.args[1] and "26" not in lookup.call_args.args[1]
    assert [p["id"] for p in route.call_args.args[0]["data"]["policies"]] == [keys["lh"]]
    u.display(data)
    text = capsys.readouterr().out
    assert MONTH in text and LEASE not in text


def test_wrong_sources_blocked(plan, monkeypatch):
    monkeypatch.setattr(ya, "answer", Mock(return_value={"items": [{"policy_id": "youth-other"}]}))
    monkeypatch.setattr(u.profile_router, "route", Mock(return_value=[{"id": "lh-other"}]))
    data = u.unified(*plan, client=object())
    assert all(i["retrieval"] == "mismatch" for i in data["items"])
    assert "other" not in json.dumps(data)


def test_independent_errors(plan, monkeypatch):
    monkeypatch.setattr(ya, "answer", Mock(side_effect=httpx.ReadTimeout("sensitive")))
    monkeypatch.setattr(u.profile_router, "route", Mock(side_effect=ValueError("sensitive")))
    data = u.unified(*plan, client=object())
    assert [i["retrieval"] for i in data["items"]] == ["error", "error"]
    assert "sensitive" not in json.dumps(data)


def test_missing_evidence_and_no_group(plan, monkeypatch):
    monkeypatch.setattr(ya.yr, "search", Mock(return_value=[]))
    data = u.unified(plan[0], u.profile_router.Facts(age=47), client=object(), kind="documents")
    assert {r["source"]: r["retrieval"] for r in data["items"]} == {
        "lh": "needs_input", "youth": "unconfirmed"}


def test_no_region_and_limit():
    _, user = u.sample()
    assert u.recommend([], user, [])["status"] == "needs_input"
    assert len(u.sample(1)[0]["data"]["policies"]) == 1


def test_selected_home():
    rows, raw = u.profile_matcher.demo()
    user, targets = u.profile_matcher.from_onboarding(raw)
    home = Property(id="test", title="연습 매물", region="부산광역시 해운대구",
                    deposit_won=10000000, monthly_rent_won=400000)
    result = u.recommend(rows, user, targets, home=home)
    assert [p["id"] for p in u.policy_evidence.policies(result)] == ["sample-2"]
