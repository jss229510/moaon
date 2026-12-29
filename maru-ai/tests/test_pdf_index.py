"""로컬 회귀 테스트. 가상 HTTP 응답으로 저장·조회 경계를 검사한다."""
import json

import httpx
import pytest

from policy_agent import pdf_index as idx, pdf_retriever as search


def notice(text):
    return dict(pan_id="123", file_name="sample.pdf", page_count=1,
                pages=[dict(page=1, text=text)])


def test_coverage_and_ids():
    text = "가나다\n" * 400 + "■ 공통 제출서류\n" + "문" * 1750
    rows = list(idx.chunks("123", notice(text)))
    covered = set()
    for row in rows:
        assert 0 < len(row["quote"]) <= idx.SIZE
        assert row["quote"] == text[row["start"]:row["end"]]
        covered.update(range(row["start"], row["end"]))
    assert covered == set(range(len(text)))
    assert rows[-1]["section"] == "공통 제출서류"
    assert len(set(map(idx.doc_id, rows))) == len(rows)
    assert idx.doc_id(rows[0]) != idx.doc_id(dict(rows[0], pan_id="456"))


@pytest.mark.parametrize("bad", [{"pan_id": "999"}, {"page_count": 2},
                                  {"pages": [{"page": 1, "text": "  "}]}])
def test_bad_notice(bad):
    with pytest.raises(ValueError):
        list(idx.chunks("123", notice("내용") | bad))


def test_partial_bulk_error():
    def handle(req):
        return httpx.Response(200, json={"errors": True, "items": [
            {"create": {"status": 400, "error": {"type": "mapping_error"}}}]})
    with httpx.Client(base_url="https://example.invalid", transport=httpx.MockTransport(handle)) as client:
        with pytest.raises(RuntimeError, match="mapping_error"):
            idx.write_batch(client, [("id", {"quote": "원문"})], [[0.1] * idx.DIMS])


def test_write_resume_verify_search(monkeypatch):
    raw = "■ 공통 제출서류\n주민등록표등본 (전부표기)"
    row, = idx.chunks("123", notice(raw))
    key = idx.doc_id(row)
    saved = {}
    requests = []
    exists = False

    def handle(req):
        nonlocal exists
        path = req.url.path
        assert path.startswith("/lh_pdf_chunks_v1")
        requests.append(path)
        if path.endswith("/_mapping"):
            if not exists:
                return httpx.Response(404)
            body = {idx.INDEX: {"mappings": idx.SCHEMA["mappings"]}}
        elif req.method == "PUT":
            exists = True
            body = {"acknowledged": True}
        elif path.endswith("/_count"):
            body = {"count": len(saved), "_shards": {"failed": 0}}
        elif path.endswith("/_mget"):
            body = {"docs": [{"_id": key, "found": key in saved}]}
        elif path.endswith("/_bulk"):
            action, doc = map(json.loads, req.content.splitlines())
            assert action == {"create": {"_id": key}}
            assert len(doc.pop("embedding")) == idx.DIMS
            saved[key] = doc
            body = {"errors": False, "items": [{"create": {"status": 201}}]}
        else:
            assert path.endswith("/_search")
            query = json.loads(req.content)
            scope = query["query"] if "query" in query else query["knn"]["filter"]
            assert scope["bool"]["filter"] == [
                {"term": {"pan_id": "123"}}, {"term": {"section": "공통 제출서류"}}]
            body = {"timed_out": False, "_shards": {"failed": 0},
                    "hits": {"hits": [{"_id": key, "_source": saved[key]}]}}
        return httpx.Response(200, json=body)

    monkeypatch.setattr(idx, "embed", lambda _, texts: [[0.1] * idx.DIMS for t in texts])
    monkeypatch.setattr(search, "vectors", lambda texts: [[0.1] * idx.DIMS for t in texts])
    with httpx.Client(base_url="https://example.invalid", transport=httpx.MockTransport(handle)) as client:
        for write in (True, True, False):
            idx.index_notice(client, "123", {key: row}, write=write)
        assert sum(path.endswith("/_bulk") for path in requests) == 1
        sources, missing = search.search_topics(client, "123", search.DOCUMENTS[:3])
        assert len(missing) == 2
        source, = sources
        assert source["quote"] == raw[source["start"]:source["end"]]
        saved[key]["pan_id"] = "999"
        with pytest.raises(ValueError, match="공고 번호"):
            search.search_topics(client, "123", search.DOCUMENTS[:3])
