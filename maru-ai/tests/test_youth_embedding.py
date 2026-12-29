import json
import sys
import tempfile
from pathlib import Path

import httpx
import pytest

from policy_agent import youth_embedding as ye


@pytest.fixture
def folder():
    with tempfile.TemporaryDirectory(dir=Path.cwd()) as directory:
        yield Path(directory)


def chunk(number, value="월세 일부 지원"):
    return ye.yc.build_chunks({
        "plcyNo": str(number), "plcyNm": "청년 월세", "plcySprtCn": value
    })[0]


@pytest.fixture
def server(monkeypatch):
    monkeypatch.setattr(ye.time, "sleep", lambda _: None)
    state = {"inputs": [], "digest": "a" * 64, "failures": 0}

    def respond(req):
        if req.url.path == "/api/tags":
            models = [{"name": ye.MODEL, "digest": state["digest"]}] if state["digest"] else []
            return httpx.Response(200, json={"models": models})
        assert req.url.path == "/api/embed"
        body = json.loads(req.content)
        assert body["truncate"] is False and body["model"] == ye.MODEL
        texts = body["input"]
        state["inputs"].append(texts)
        if state["failures"] and len(state["inputs"]) > state.get("after", 0):
            state["failures"] -= 1
            raise httpx.ReadError("disconnected", request=req)
        if "status" in state:
            return httpx.Response(state["status"])
        if state.get("switch"):
            state["digest"] = "b" * 64
        return httpx.Response(200, json={"embeddings": [[0.5] * ye.DIMS for _ in texts]})

    with httpx.Client(base_url=ye.URL, transport=httpx.MockTransport(respond)) as client:
        yield client, state


def test_distinct_policies_share_input_without_losing_ids(server, folder):
    client, state = server
    chunks = [chunk(1), chunk(2), chunk(3, "임차료 지원")]
    data = ye.build(client, chunks, folder)
    ye.verify(data, chunks)
    assert state["inputs"] == [[ye.yc.make_text(chunks[i]) for i in (0, 2)]]
    assert [r["chunk"]["policy_id"] for r in data["records"]] == ["youth-1", "youth-2", "youth-3"]


def test_resume_after_disconnect(server, folder, monkeypatch):
    client, state = server
    monkeypatch.setattr(ye, "BATCH_SIZE", 2)
    chunks = [chunk(n, f"지원금 {n}만원") for n in range(3)]
    state.update(failures=3, after=1)
    with pytest.raises(httpx.ReadError):
        ye.build(client, chunks, folder)
    assert len(state["inputs"]) == 4
    assert len(list(folder.glob("*.json"))) == 1
    ye.verify(ye.build(client, chunks, folder), chunks)
    assert state["inputs"][4:] == [[ye.yc.make_text(chunks[-1])]]


def test_transient_retry(server, folder):
    client, state = server
    state.update(failures=1)
    ye.build(client, [chunk(1)], folder)
    assert len(state["inputs"]) == 2


def test_bad_request_not_retried(server, folder):
    client, state = server
    state.update(status=400)
    with pytest.raises(httpx.HTTPStatusError):
        ye.build(client, [chunk(1)], folder)
    assert len(state["inputs"]) == 1 and not list(folder.iterdir())


def test_missing_model(server, folder):
    client, state = server
    state.update(digest=None)
    with pytest.raises(ValueError, match="SSH"):
        ye.build(client, [chunk(1)], folder)
    assert state["inputs"] == []


def test_changed_context_and_model_do_not_reuse(server, folder):
    client, state = server
    c = chunk(1)
    ye.build(client, [c], folder)
    ye.build(client, [c], folder)
    assert len(state["inputs"]) == 1
    c["organization"] = "다른 기관"
    ye.build(client, [c], folder)
    state["digest"] = "c" * 64
    ye.build(client, [c], folder)
    assert len(state["inputs"]) == 3


def test_model_changed_mid_run(server, folder):
    client, state = server
    state.update(switch=True)
    with pytest.raises(ValueError, match="모델 버전"):
        ye.build(client, [chunk(1)], folder)


def test_corrupted_cache_rebuilt(server, folder):
    client, state = server
    ye.build(client, [chunk(1)], folder)
    path = next(folder.glob("*.json"))
    saved = ye.yc.read(path)
    saved["vectors"][0][0] = 0.9
    ye.yc.save(path, saved)
    ye.build(client, [chunk(1)], folder)
    assert len(state["inputs"]) == 2


@pytest.mark.parametrize("value", [None, [], [1.0], [0] * ye.DIMS, [True] * ye.DIMS,
                                   [float("inf")] * ye.DIMS, [float("nan")] * ye.DIMS])
def test_bad_vector(value):
    with pytest.raises(ValueError):
        ye.check_vector(value)


def test_offline_verify_detects_modified_records(server, folder):
    client, _ = server
    rows = [chunk(1), chunk(2)]
    data = ye.build(client, rows, folder)
    with pytest.raises(ValueError, match="개수"):
        ye.verify(data, rows[:1])
    with pytest.raises(ValueError, match="불일치"):
        ye.verify(data, rows[::-1])
    data["records"][0]["embedding"][1] = 0.7
    with pytest.raises(ValueError, match="변경"):
        ye.verify(data, rows)


def test_verify_cli_no_server_and_stale_chunks(server, folder, monkeypatch):
    client, _ = server
    src, chunks, out = [folder / n for n in ("source.json", "chunks.json", "result.json")]
    monkeypatch.setattr(ye.yc, "SOURCE", src)
    monkeypatch.setattr(ye.yc, "OUTPUT", chunks)
    monkeypatch.setattr(ye, "OUTPUT", out)
    ye.yc.save(src, [{"plcyNo": "1", "plcyNm": "청년 월세", "plcySprtCn": "월세 일부 지원"}])
    ye.yc.save(chunks, [chunk(1)])
    ye.yc.save(out, ye.build(client, [chunk(1)], folder / "cache"))
    monkeypatch.setattr(sys, "argv", ["youth_embedding", "--verify"])
    monkeypatch.setattr(ye.httpx, "Client", lambda **kw: pytest.fail("서버 호출 금지"))
    ye.main()
    ye.yc.save(chunks, [chunk(2)])
    with pytest.raises(SystemExit):
        ye.main()
