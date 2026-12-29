"""실제 서버나 비밀번호 없이 색인 요청과 중단 후 복구를 검증한다."""
import json

import httpx
import pytest

from policy_agent import youth_index as idx


DIGEST = "a" * 64


class Server:
    def __init__(self):
        self.mapping = None
        self.docs = {}
        self.writes = []
        self.failure = None

    def handle(self, req):
        path = req.url.path
        assert path.split("/")[1] == idx.INDEX
        if req.method == "PUT":
            assert path == "/" + idx.INDEX and self.mapping is None
            self.mapping = json.loads(req.content)["mappings"]
            self.writes.append("create")
            return httpx.Response(200, json={"acknowledged": True})
        if path.endswith("/_mapping"):
            if self.mapping is None:
                return httpx.Response(404)
            result = {idx.INDEX: {"mappings": self.mapping}}
        elif path.endswith("/_count"):
            query = json.loads(req.content)["query"]
            total = len(self.docs)
            if "exists" in query:
                assert query["exists"]["field"] == "embedding"
                total = sum("embedding" in doc for doc in self.docs.values())
            result = {"count": total, "_shards": {"failed": 0}}
        elif path.endswith("/_refresh"):
            self.writes.append("refresh")
            result = {"_shards": {"failed": 0}}
        elif path.endswith("/_mget"):
            assert req.url.params["_source_excludes"] == "embedding"
            found = []
            for key in json.loads(req.content)["ids"]:
                item = {"_id": key, "found": key in self.docs}
                if key in self.docs:
                    item["_source"] = {k: v for k, v in self.docs[key].items() if k != "embedding"}
                found.append(item)
            result = {"docs": found}
        else:
            assert path.endswith("/_bulk") and req.content.endswith(b"\n")
            assert req.headers["Content-Type"] == "application/x-ndjson"
            items = []
            lines = iter(req.content.splitlines())
            for action, body in zip(lines, lines, strict=True):
                key = json.loads(action)["create"]["_id"]
                assert key not in self.docs
                if self.failure == "partial" and items:
                    items.append({"create": {"_id": key, "status": 429, "error": {"type": "busy"}}})
                    continue
                self.docs[key] = json.loads(body)
                self.writes.append(key)
                items.append({"create": {"_id": key, "status": 201}})
                if self.failure == "disconnect":
                    raise httpx.ReadError("응답 끊김", request=req)
            if self.failure == "short":
                items.pop()
            result = {"errors": self.failure == "partial", "items": items}
        return httpx.Response(200, json=result)


@pytest.fixture
def service():
    server = Server()
    with httpx.Client(base_url="https://test.invalid", transport=httpx.MockTransport(server.handle)) as client:
        yield server, client


@pytest.fixture
def docs():
    chunks = idx.yc.convert([{"plcyNo": str(n), "plcyNm": "청년월세", "plcySprtCn": "월세 지원"}
                             for n in range(3)])
    vector = [0.5] * idx.ye.DIMS
    return {c["chunk_id"]: {**c, "embedding": vector, "vector_hash": idx.ye.fingerprint(vector)}
            for c in chunks}


def test_schema(docs):
    assert set(next(iter(docs.values()))) == set(idx.FIELDS)
    assert idx.FIELDS["quote"]["analyzer"] == "nori"
    assert idx.FIELDS["embedding"]["dims"] == 1024
    assert idx.FIELDS["region_codes"]["type"] == "keyword"
    assert idx.INDEX == "youth_policy_chunks_v1"


def test_verify_never_creates(service, docs):
    server, client = service
    with pytest.raises(ValueError, match="없습니다"):
        idx.index_documents(client, DIGEST, docs)
    assert not server.writes


def test_repeated_write_and_verify(service, docs, monkeypatch):
    server, client = service
    monkeypatch.setattr(idx, "BATCH_SIZE", 2)
    for _ in range(2):
        idx.index_documents(client, DIGEST, docs, write=True)
    assert server.docs == docs
    assert [k for k in server.writes if k in docs] == list(docs)
    server.writes.clear()
    idx.index_documents(client, DIGEST, docs)
    assert not server.writes


@pytest.mark.parametrize(("failure", "error"), [
    ("partial", RuntimeError), ("disconnect", httpx.ReadError), ("short", RuntimeError),
])
def test_resume(service, docs, failure, error):
    server, client = service
    server.failure = failure
    with pytest.raises(error):
        idx.index_documents(client, DIGEST, docs, write=True)
    server.failure = None
    idx.index_documents(client, DIGEST, docs, write=True)
    assert server.docs == docs
    assert [k for k in server.writes if k in docs] == list(docs)


@pytest.mark.parametrize("problem", ["digest", "dims", "quote", "hash", "extra", "missing_vector"])
def test_incompatible_server_stops_before_addition(service, docs, problem):
    server, client = service
    idx.index_documents(client, DIGEST, docs, write=True)
    server.docs.popitem()
    first = next(iter(server.docs.values()))
    if problem == "digest":
        server.mapping["_meta"]["model_digest"] = "b" * 64
    elif problem == "dims":
        server.mapping["properties"]["embedding"]["dims"] = 512
    elif problem == "quote":
        first["quote"] = "다른 원문"
    elif problem == "hash":
        first["vector_hash"] = "wrong"
    elif problem == "extra":
        server.docs["other"] = first
    else:
        del first["embedding"]
    server.writes.clear()
    with pytest.raises(ValueError):
        idx.index_documents(client, DIGEST, docs, write=True)
    assert not any(k in docs for k in server.writes)


def test_read_only_reports_missing(service, docs):
    server, client = service
    server.mapping = idx.schema(DIGEST)["mappings"]
    with pytest.raises(RuntimeError, match="누락"):
        idx.index_documents(client, DIGEST, docs)
    assert not server.writes
