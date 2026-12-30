"""Elasticsearch와 Ollama 대신 모의 응답으로 검색 범위와 근거를 검증한다."""
import json

import httpx
import pytest

from policy_agent import youth_chunker as yc
from policy_agent import youth_retriever as yr


def chunks(number, name="청년월세 지원", code="28237"):
    return yc.build_chunks({"plcyNo": number, "plcyNm": name, "zipCd": code,
                            "plcySprtCn": "월 임차료 지원", "earnEtcCn": "소득 확인",
                            "aplyYmd": "20260101 ~ 20260201"})


def fake_client(*replies):
    history = []

    def handle(req):
        assert req.method == "POST" and req.url.path == "/youth_policy_chunks_v1/_search"
        body = json.loads(req.content)
        assert "embedding" in body["_source"]["excludes"]
        history.append(body)
        reply = replies[len(history) - 1]
        if isinstance(reply, dict):
            return httpx.Response(200, json=reply)
        hits = [{"_index": yr.idx.INDEX, "_id": c["chunk_id"], "_source": c} for c in reply]
        return httpx.Response(200, json={"timed_out": False, "_shards": {"failed": 0}, "hits": {"hits": hits}})

    return httpx.Client(base_url="https://test.invalid", transport=httpx.MockTransport(handle)), history


def test_hybrid_scopes_and_period_join(monkeypatch):
    a, _, p1 = chunks("001")
    b, _, p2 = chunks("002")
    client, sent = fake_client([a, b], [b], [p2, p1])
    monkeypatch.setattr(yr, "question_vector", lambda client, q: [0.1] * 1024)
    with client:
        result = yr.search(client, "청년월세", region="인천광역시", kind="benefit")
    assert [r["policy_id"] for r in result] == ["youth-002", "youth-001"]
    assert result[0]["ranks"] == {"bm25": 2, "knn": 1}
    assert result[0]["period_chunk_id"] == p2["chunk_id"]
    assert result[1]["period_chunk_id"] == p1["chunk_id"]
    scope = sent[0]["query"]["bool"]["filter"]
    assert scope == sent[1]["knn"]["filter"]["bool"]["filter"]
    assert {"term": {"type": "benefit"}} in scope
    assert {"prefix": {"region_codes": "28"}} in scope[-1]["bool"]["should"]
    assert len(sent[1]["knn"]["query_vector"]) == 1024


def test_one_per_policy_but_multiple_with_id():
    a, b, period = chunks("007")
    for number, expected in [(None, 1), ("007", 2), ("youth-007", 2)]:
        client, calls = fake_client([a, b], [period])
        with client:
            rows = yr.search(client, "지원 요건", region="28237", policy_id=number, bm25_only=True)
        assert len(rows) == expected
        scope = calls[0]["query"]["bool"]["filter"]
        assert {"term": {"region_codes": "28237"}} in scope[-1]["bool"]["should"]
        if number:
            assert {"term": {"policy_id": "youth-007"}} in scope


def test_district_search_includes_parent_across_both_searches_and_period(monkeypatch):
    benefit, _, period = chunks("1", code="44130")
    client, sent = fake_client([benefit], [benefit], [period])
    monkeypatch.setattr(yr, "question_vector", lambda *_: [0.1] * 1024)
    with client:
        result = yr.search(client, "월세", region="44131", kind="benefit")
    assert result[0]["period_chunk_id"] == period["chunk_id"]
    for body in sent:
        filters = (body["knn"]["filter"] if "knn" in body else body["query"])["bool"]["filter"]
        scope = next(f["bool"]["should"] for f in filters if "bool" in f)
        assert {i["term"]["region_codes"] for i in scope} == {"44130", "44131"}
    assert set(yr.region_codes("44130")) == {"44130", "44131", "44133"}
    assert set(yr.region_codes("41597")) == {"41590", "41597"}
    assert yr.region_codes("11110") == ("11110",)


def test_district_search_rejects_sibling_even_on_same_city_hit():
    client, _ = fake_client([chunks("1", code="44133")[0]])
    with client, pytest.raises(ValueError, match="범위"):
        yr.search(client, "월세", region="44131", bm25_only=True)


def test_bm25_only_focus_no_period(monkeypatch):
    a = chunks("1", "기숙사")[0]
    b = chunks("2")[0]
    client, calls = fake_client([a, b], [])
    monkeypatch.setattr(yr, "question_vector", lambda *_: pytest.fail("Ollama 호출 금지"))
    with client:
        rows = yr.search(client, "월세 지원", focus="월세 이사비", bm25_only=True)
    assert len(calls) == 2
    assert [r["plcy_no"] for r in rows] == ["2"]
    assert rows[0]["application_period"] is None


def test_empty_no_extra_request():
    client, calls = fake_client([])
    with client:
        assert yr.search(client, "서류", kind="documents", bm25_only=True) == []
    assert len(calls) == 1


@pytest.mark.parametrize("change", [
    {"quote": "바뀐 내용"}, {"source": "lh"}, {"region_codes": ["51110"]},
    {"policy_id": "youth-99"}, {"end": 234}, {"type": "documents"}, {"label": "다른 항목"},
])
def test_out_of_scope_or_tampered(change):
    client, _ = fake_client([chunks("1")[0] | change])
    with client, pytest.raises(ValueError, match="범위"):
        yr.search(client, "월세", region="인천", policy_id="1", kind="benefit", bm25_only=True)


def test_unrelated_period_rejected():
    client, _ = fake_client([chunks("1")[0]], [chunks("2")[-1]])
    with client, pytest.raises(ValueError, match="범위"):
        yr.search(client, "월세", bm25_only=True)


@pytest.mark.parametrize("problem", [{"timed_out": True}, {"timed_out": False, "_shards": {"failed": 1}}])
def test_partial_results_rejected(problem):
    client, _ = fake_client(problem)
    with client, pytest.raises(RuntimeError):
        yr.search(client, "월세", bm25_only=True)


@pytest.mark.parametrize("args", [
    {"region": "잘못된지역"}, {"policy_id": "lh-1"}, {"top_k": 0}, {"kind": "wrong"},
])
def test_invalid_scope(args):
    with pytest.raises(ValueError):
        yr.search(None, "월세", **args)


def test_redaction_both_paths(monkeypatch):
    client, calls = fake_client([], [])
    queries = []
    monkeypatch.setattr(yr, "question_vector", lambda _, q: queries.append(q) or [0.5] * 1024)
    with client:
        yr.search(client, "청년월세 010-1234-5678")
    assert queries and "010-1234-5678" not in str(queries + calls)


def test_embedding_version_checked(monkeypatch):
    monkeypatch.setattr(yr.ye, "model_digest", lambda _: "b" * 64)
    monkeypatch.setattr(yr.ye, "request_vectors", lambda *_: [[0.5] * 1024])

    def mapping(req):
        assert req.url.path == "/" + yr.idx.INDEX + "/_mapping"
        return httpx.Response(200, json={yr.idx.INDEX: {"mappings": yr.idx.schema("a" * 64)["mappings"]}})

    with httpx.Client(base_url="https://test.invalid", transport=httpx.MockTransport(mapping)) as client:
        with pytest.raises(ValueError, match="모델 버전"):
            yr.question_vector(client, "청년 월세")
