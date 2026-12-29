"""외부 접속 없이 두 검색 결과의 결합 규칙과 실제 HTTP 요청 형식을 확인한다."""
import json

import httpx
import pytest

from policy_agent import dual_retriever as dual
from policy_agent.embedding import DIMS
from policy_agent.index_schema import INDEX_NAME
from policy_agent.pdf_index import INDEX, SCHEMA, doc_id


TOPIC = dual.multi.DOCUMENTS[2]
TEXT = "주민등록표등본\n(전부표기)"
CHUNK = dict(pan_id="123", file_name="123.pdf", page=13, section=TOPIC.section,
             start=50, end=50 + len(TEXT), quote=TEXT)
ROW = dict(pan_id="123", file_name="공고문.pdf", file_id="1", page=13,
           type="documents", quote="주민등록표등본 (전부표기)")


def merge(rows, chunks):
    return dual.combine("123", [TOPIC], {TOPIC.label: (rows, chunks)})


def test_alias_and_original_offsets():
    result = merge([ROW], [CHUNK, CHUNK])
    assert result["both"] == 1 and result["pdf_only"] == 0
    source, = result["sources"]
    assert source["quote"] == TEXT and source["start"] == 50
    assert source["matches"][0]["requirement_rank"] == 1


@pytest.mark.parametrize("change", [
    {"pan_id": "999"}, {"page": 99}, {"type": "eligibility"},
    {"file_id": "2"}, {"quote": "입학증명서"}, {"quote": ""},
])
def test_mismatched_extraction_does_not_count(change):
    result = merge([ROW | change], [CHUNK])
    assert result["both"] == 0 and result["pdf_only"] == 1


def test_no_unverified_claim():
    result = merge([ROW], [CHUNK | {"section": "본문"}, CHUNK | {"pan_id": "999"}])
    assert result["missing"] == [TOPIC.label] and not result["sources"]


def test_shared_asset_and_car_source():
    topics = dual.multi.CONDITIONS[-2:]
    text = "④ 신청자 본인의 총 자산가액 합산기준이 111만원 이하이고, 자동차를 소유하지 않을 것"
    chunk = CHUNK | {"section": topics[0].section, "quote": text, "end": 50 + len(text)}
    row = ROW | {"quote": "신청자 본인의 총 자산가액", "type": "eligibility"}
    result = dual.combine("123", topics, {t.label: ([row], [chunk]) for t in topics})
    assert len(result["sources"]) == 1
    assert result["both"] == result["pdf_only"] == 1


def test_http_search_reuses_vector_and_filters(monkeypatch):
    calls = []
    vector = [0.1] * DIMS

    def respond(req):
        path = req.url.path
        if path == f"/{INDEX}/_mapping":
            return httpx.Response(200, json={INDEX: {"mappings": SCHEMA["mappings"]}})
        assert path in (f"/{INDEX_NAME}/_search", f"/{INDEX}/_search")
        body = json.loads(req.content)
        is_pdf = path == f"/{INDEX}/_search"
        if "knn" in body:
            assert body["knn"]["query_vector"] == vector
            filters = body["knn"]["filter"]["bool"]["filter"]
        else:
            filters = body["query"]["bool"]["filter"]
        assert filters == [{"term": {"pan_id": "123"}},
                           {"term": {"section": TOPIC.section} if is_pdf else {"type": TOPIC.kind}}]
        calls.append((path, "knn" in body))
        hit = {"_id": doc_id(CHUNK) if is_pdf else "item", "_score": 1,
               "_source": CHUNK if is_pdf else ROW}
        return httpx.Response(200, json={"timed_out": False, "_shards": {"failed": 0},
                                        "hits": {"hits": [hit]}})

    monkeypatch.setattr(dual.pdf, "vectors", lambda queries: [vector])
    with httpx.Client(base_url="https://example.invalid", transport=httpx.MockTransport(respond)) as client:
        result = dual.retrieve(client, "123", [TOPIC])
    assert result["both"] == 1 and len(set(calls)) == 4
