"""테스트용 가상 공고. Ollama, Elasticsearch, 개인 파일 없이 실행할 수 있다."""
from unittest.mock import Mock

import pytest

from policy_agent import multi_query_retriever as multi
from policy_agent.query_analyzer_v2 import SearchPlan


def plan(query="대학생의 신청 조건과 필요한 서류를 알려주세요.", intent="both", group="대학생"):
    return SearchPlan(original_query=query, intent=intent, applicant_group=group,
                      keywords=[group or "주택"], search_query=group or "주택")


def hit(page, quote, pan="123", kind="eligibility"):
    return dict(id=f"{pan}-{page}-{quote}", pan_id=pan, file_name="demo.pdf",
                file_id="1", type=kind, quote=quote, page=page)


@pytest.fixture
def pages(monkeypatch):
    data = {
        4: "3-1. 대학생 계층\n② 혼인 중이 아닐 것\n",
        5: "④ 신청자 본인의 총 자산가액 합산기준이 111만원 이하이고, 자동차를 소유하지 않을 것\n",
        6: "3-2. 청년 계층\n② 혼인 중이 아닐 것\n",
        9: "■ 공통 제출서류\n주민등록표등본\n(전부표기)\n",
    }
    monkeypatch.setattr(multi.rag, "load_pages", lambda pan: ("1", "demo.pdf", data))
    return data


def test_topics():
    assert len(multi.topics_for(plan())) == 10
    assert [t.label for t in multi.topics_for(plan("대학생 소득은?", "eligibility"))] == ["소득"]
    assert all(t.kind == "documents" for t in multi.topics_for(plan("대학생 서류", "documents")))
    assert not multi.topics_for(plan("예술인 서류", "documents", "예술인"))
    assert not multi.topics_for(plan("대학생인데 부모님 집이 있어요", "eligibility"))


def test_batch_and_scoping(monkeypatch, pages):
    embed = Mock(return_value=[[i] for i in range(10)])
    monkeypatch.setattr(multi, "embed", embed)
    bm25 = Mock(return_value=[hit(6, "혼인 중이 아닐 것"), hit(4, "혼인 중이 아닐 것")])
    knn = Mock(return_value=[hit(4, "혼인 중이 아닐 것")])
    monkeypatch.setattr(multi, "search_bm25", bm25)
    monkeypatch.setattr(multi, "search_knn", knn)
    _, sources, missing = multi.retrieve(None, plan(), "123")
    assert embed.call_count == 1 and len(embed.call_args.args[1]) == 10
    assert bm25.call_count == knn.call_count == 10
    for i, t in enumerate(multi.CONDITIONS + multi.DOCUMENTS):
        filters = bm25.call_args_list[i].args[1]["query"]["bool"]["filter"]
        assert filters == [{"term": {"pan_id": "123"}}, {"term": {"type": t.kind}}]
        assert knn.call_args_list[i].kwargs == dict(pan_id="123", kind=t.kind, top_k=12)
        assert knn.call_args_list[i].args[1] == [i]
    assert [s["page"] for s in sources] == [4, 5, 9]
    assert sources[1]["labels"] == ["자산", "자동차"]
    assert "소득" in missing and "학적" in missing


def test_foreign_or_unverified_hits_never_count_as_matches(pages):
    rows = [hit(4, "혼인 중이 아닐 것", pan="999"), hit(6, "혼인 중이 아닐 것"),
            hit(4, "혼인 중이 아닐 것", kind="documents"), hit(4, "혼인 중이 아닐 것 (임의 조건)")]
    _, sources, _ = multi.collect_topics("123", multi.CONDITIONS, {"혼인": rows})
    assert sources[0]["origins"] == {"혼인": "원문 보완"}
    assert sources[0]["page"] == 4


def test_alternate_wording_uses_ranked_evidence(pages):
    pages[4] = "3-1. 대학생 계층\n② 미혼일 것\n"
    rows = [hit(4, "② 미혼일 것")]
    _, sources, _ = multi.collect_topics("123", multi.CONDITIONS, {"혼인": rows})
    assert sources[0]["origins"]["혼인"].startswith("검색")


def test_empty_search_and_missing_group(monkeypatch):
    monkeypatch.setattr(multi, "ranked_candidates", lambda *args: {"혼인": []})
    with pytest.raises(RuntimeError, match="검색 후보"):
        multi.retrieve(None, plan(), "123")
    with pytest.raises(ValueError, match="계층"):
        multi.retrieve(None, plan("부모님이 집을 보유", "eligibility", None), "123")
