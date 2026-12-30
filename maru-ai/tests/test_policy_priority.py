"""23-2. 외부 서비스 없이 공고 유형, 근거 선택, 확인 순서를 검증한다."""
from unittest.mock import Mock

import pytest

from policy_agent import unified_policy_search as u, youth_chunker, youth_policy_answer as ya


def youth_item(monkeypatch, text, draft=None, query="월세 계약 시 지원 내용은?"):
    docs = youth_chunker.build_chunks(dict(plcyNo="1", plcyNm="주거비 지원", plcySprtCn=text))
    rows = [dict(d, id=d["chunk_id"], application_period="", period_chunk_id=None) for d in docs]
    monkeypatch.setattr(ya.yr, "search", Mock(return_value=rows))
    model = Mock(return_value=draft)
    monkeypatch.setattr(ya, "ask_qwen", model)
    result = ya.answer(None, query, kind="benefit")
    return result["items"][0], model


@pytest.mark.parametrize("text", ["월세 최대 20만원 지원", "월세 또는 전세대출이자 중 하나를 지원"])
def test_only_line(monkeypatch, text):
    item, model = youth_item(monkeypatch, text + "\n")
    model.assert_not_called()
    assert item["generation"] == "direct_quote" and item["selected"] == [1]
    assert item["evidence"][0]["quote"] == text and not item["fallback_reason"]


def test_single_opposite_line(monkeypatch):
    item, model = youth_item(monkeypatch, "전세자금 대출이자만 지원")
    assert item["selected"] == [] and item["warnings"]
    model.assert_not_called()


@pytest.mark.parametrize("ids,reason", [([], "선택하지"), ([3], "범위를 벗어난")])
def test_specific_failure(monkeypatch, ids, reason):
    item, model = youth_item(monkeypatch, "월세 지원\n관리비 제외", ya.Draft(line_ids=ids, guide=""))
    model.assert_called_once()
    assert item["generation"] == "fallback" and reason in item["fallback_reason"]
    assert item["selected"] == [1, 2]


def test_multiple_lines_use_model(monkeypatch):
    item, model = youth_item(monkeypatch, "월세 지원\n관리비 제외", ya.Draft(line_ids=[2], guide=""))
    model.assert_called_once()
    assert item["selected"] == [2] and item["generation"] == "qwen_selection"


def permanent_result(monkeypatch, text, pan="123"):
    row = dict(pan_id=pan, page=2, start=21, file_name="test.pdf", quote=text)
    hits = Mock(return_value=[row])
    monkeypatch.setattr(u.pdf_retriever, "hits", hits)
    route = Mock(side_effect=AssertionError("행복주택 계층 검색 호출"))
    monkeypatch.setattr(u.profile_router, "route", route)
    p = dict(id="lh-123-09-연습", title="영구 임대주택 모집", checks=[], evidence=[])
    data = u.unified(dict(status="ok", data=dict(policies=[p])),
                     u.profile_router.Facts(age=26, student=True), client=object(), qwen=True)
    hits.assert_called_once()
    assert hits.call_args.args[1]["query"]["bool"]["filter"] == [{"term": {"pan_id": "123"}}]
    assert not data["questions"] and not data["groups"]
    return data["items"][0]


def test_permanent_original_span(monkeypatch):
    text = "3. 신청자격 \r\n입주자 모집공고일 현재 무주택세대구성원\r\n으로서 요건을 갖춘 자\r\n■ 성년자"
    item = permanent_result(monkeypatch, text)
    s = item["general_source"]
    assert item["retrieval"] == "general" and s["page"] == 2
    assert s["quote"] == text[s["start"]-21:s["end"]-21]
    assert s["quote"].endswith("갖춘 자")


def test_permanent_other_pan(monkeypatch):
    result = permanent_result(monkeypatch, "3. 신청자격\n모집공고일 무주택\n■ 기타", "456")
    assert result["retrieval"] == "mismatch" and "general_source" not in result


@pytest.mark.parametrize("text", ["청년 계층", "신청자격\n모집공고일 현재 무주택세대구성원으로서"])
def test_no_general_inference(monkeypatch, text):
    result = permanent_result(monkeypatch, text)
    assert result["retrieval"] == "unconfirmed" and "general_source" not in result


def test_stable_ranking_with_closed_last(monkeypatch):
    statuses = ["기간 미확인", "기재된 신청 기간 종료", "기재된 신청 기간 내", "기간 미확인"]
    policies = [dict(id=f"youth-{i:020d}", title="지원") for i in range(4)]
    def details(client, key, *args):
        return dict(retrieval="matched", detail={"status": statuses[int(key[-1])]})
    monkeypatch.setattr(u, "youth_details", details)
    raw = dict(status="ok", data=dict(policies=policies))
    plain = u.unified(raw, u.profile_router.Facts(), client=object())
    ranked = u.unified(raw, u.profile_router.Facts(), client=object(), rank=True)
    assert [row["policy"] for row in plain["items"]] == policies
    assert [r["original_rank"] for r in ranked["items"]] == [3, 1, 4, 2]
    assert all(r["rank_reason"] for r in ranked["items"])
