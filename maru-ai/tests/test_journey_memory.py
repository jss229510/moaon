"""격리된 SQLite와 가짜 Spring으로 저장 실패, 재접속, 작업별 정리를 검증한다."""
import sqlite3
from datetime import UTC, datetime
from types import SimpleNamespace
from uuid import uuid4

import httpx
import pytest
from fastapi.testclient import TestClient

from app.main import create_app
from app.orchestration import journey_memory
from app.orchestration.gateway import SpringGateway
from app.orchestration.store import StateStore


@pytest.fixture
def memory(tmp_path):
    records = {"homes": [], "policies": {}, "receipts": {}}
    database = tmp_path / "memory.db"

    def spring(request):
        owner = request.headers["Authorization"].removeprefix("Bearer ")
        if request.url.path == "/api/users/me":
            return httpx.Response(200, json={"userId": owner})
        assert request.url.path == "/api/my/state/journey-memory-records"
        return httpx.Response(records.get("status", 200), json=records if owner == "u" else {"homes": [], "policies": {}})

    service = SimpleNamespace(store=StateStore(database), gateway=SpringGateway("http://localhost", httpx.MockTransport(spring)),
                              agents=SimpleNamespace(testing=True))
    with TestClient(create_app(orchestrator=service, service_token="s" * 32, testing=True)) as client:
        def call(action, task=None, owner="u", **params):
            return client.post("/internal/ai/v1/journey/memory", json={"action": action, "taskId": task, **params},
                               headers={"Authorization": "Bearer " + "s" * 32, "X-Authenticated-User": owner,
                                        "X-User-Authorization": "Bearer " + owner})
        yield call, records, service, database


def test_interrupted_home_resumes_only_for_owner_after_restart(memory):
    call, _, service, database = memory
    task = str(uuid4())
    point = dict(kind="homes", label="갈산동 매물 검색", labels=["세원빌딩"], view=2, pickedId="h1",
                 maruFlow={"savedAnswers": ["지하철"]}, agentRequest={"excluded_topics": ["대출"]})
    assert call("checkpoint", task, point=point).status_code == 200
    service.store = StateStore(database)
    found = call("lookup", query="세원 빌딩 다시 볼래").json()
    assert found["pending"] == [{"id": task, "kind": "homes", "label": point["label"]}]
    assert not found["saved"]
    assert not call("lookup", owner="other", query="매물").json()["pending"]
    assert call("resume", task, owner="other").status_code == 409
    assert call("resume", task).json()["point"]["maruFlow"] == point["maruFlow"]


def test_failed_save_then_confirm_only_matching_home(memory):
    call, records, service, _ = memory
    home, policy = str(uuid4()), str(uuid4())
    point = dict(kind="homes", view=2, label="세원빌딩", pickedId="h1", agentRequest={"text": "매물 원문"})
    call("checkpoint", home, point=point).raise_for_status()
    call("checkpoint", policy, point=dict(kind="policy", view=6, label="청년월세", homeId="h1",
                                         questions={"p1": {"question": "신청 서류"}}, started=True)).raise_for_status()
    assert not call("confirm", home).json()["completed"]
    records["status"] = 503
    assert call("confirm", home).status_code == 503
    del records["status"]
    assert call("resume", home).json()["point"]["agentRequest"] == point["agentRequest"]
    item = {"id": "wrong", "kind": "homes", "title": "세원빌딩", "region": "갈산동",
            "receiptIds": [home], "deposit": 1000, "rent": 50}
    records["homes"] = [item]
    assert not call("confirm", home).json()["completed"]
    item["id"] = "h1"
    assert call("confirm", home).json()["completed"]
    assert call("checkpoint", home, point=point).json()["completed"]
    with service.store._db() as db:
        assert db.execute("SELECT point FROM journey_tasks WHERE id=?", (home,)).fetchone()[0] is None
    found = call("lookup", query="세원빌딩").json()
    assert not found["pending"]
    assert found["saved"] == [{k: v for k, v in item.items() if k != "receiptIds"}]
    assert call("resume", policy).json()["point"]["questions"]["p1"]["question"] == "신청 서류"


def test_policy_requires_all_bookmarks_and_receipt_for_same_home(memory):
    call, records, _, _ = memory
    task = str(uuid4())
    policies = {"p1": "월세 지원", "p2": "이사비"}
    call("checkpoint", task, point=dict(kind="policy", view=6, homeId="h1", label="지원 조합",
                                        policies=policies, started=True)).raise_for_status()
    assert call("lookup", query="정책 다시 보여줘").json()["pending"][0]["id"] == task
    records["receipts"][task] = {"ids": ["p1", "p2"], "homeId": "h1", "home": "세원빌딩"}
    records["policies"]["p1"] = policies["p1"]
    assert not call("confirm", task).json()["completed"]
    records["policies"].update(policies)
    records["receipts"][task]["homeId"] = "wrong"
    assert not call("confirm", task).json()["completed"]
    records["receipts"][task]["homeId"] = "h1"
    assert call("resume", task).status_code == 409
    assert call("confirm", task).json()["completed"]
    result = call("lookup", query="월세 지원").json()
    assert not result["pending"] and [p["id"] for p in result["saved"]] == ["p1"]
    del records["policies"]["p1"]
    assert not call("lookup", query="월세 지원").json()["saved"]


def test_panel_only_clears_the_verified_task_and_preserves_other_work(memory):
    call, records, service, database = memory
    housing, current, other = (str(uuid4()) for _ in range(3))
    point = dict(kind="policy", view=6, homeId="selected-home", label="월세 지원",
                 policies={"p1": "월세 지원"}, started=True, questions={"p1": {"query": "필요 서류"}})
    call("checkpoint", current, point=point).raise_for_status()
    call("checkpoint", other, point=point).raise_for_status()
    call("checkpoint", housing, point=dict(kind="homes", view=2, label="매물 비교", pickedId="selected-home")).raise_for_status()
    records["homes"] = [{"id": "selected-home", "kind": "homes", "title": "세원빌딩", "receiptIds": []}]
    assert call("list", owner="another").json()["pending"] == []
    records["status"] = 503
    assert call("list").status_code == 503
    assert call("confirm", current).status_code == 503
    del records["status"]
    service.store = StateStore(database)
    records["policies"]["p1"] = "월세 지원"
    pending = call("list").json()["pending"]
    assert [(item["id"], item["count"]) for item in pending] == [(housing, 1), (other, 2)]
    assert all(set(item) == ({"id", "kind", "label", "homeId", "region", "updatedAt", "count"}
                             if item["kind"] == "policy" else {"id", "kind", "label", "updatedAt", "count"})
               for item in pending)
    assert call("resume", current).json()["point"]["questions"] == point["questions"]
    records["receipts"][current] = {"homeId": "selected-home", "ids": ["p1"]}
    result = call("list").json()
    assert result["completedIds"] == [current]
    assert {item["id"] for item in result["pending"]} == {other, housing}
    assert call("resume", current).status_code == 409
    assert call("resume", other).json()["point"]["questions"] == point["questions"]
    assert call("resume", housing).json()["point"]["pickedId"] == "selected-home"
    assert call("lookup", query="세원빌딩").json()["saved"][0]["id"] == "selected-home"


def test_list_uses_latest_change_and_does_not_touch_identical_checkpoints(memory, monkeypatch):
    call, _, _, _ = memory
    older, newer, distinct = (str(uuid4()) for _ in range(3))
    clock = datetime(2027, 1, 2, 15, 0, tzinfo=UTC)
    monkeypatch.setattr(journey_memory, "datetime", SimpleNamespace(now=lambda zone: clock))
    point = dict(kind="homes", view=-1, label="동네·매물 찾기")
    call("checkpoint", older, point=point).raise_for_status()
    clock = clock.replace(minute=1)
    call("checkpoint", newer, point=dict(point, label=" 동네·매물  찾기 ")).raise_for_status()
    call("checkpoint", distinct, point=dict(point, label="금천구 월세")).raise_for_status()
    clock = clock.replace(minute=2)
    call("checkpoint", older, point=dict(point, maruFlow={"started": True})).raise_for_status()
    clock = clock.replace(minute=3)
    call("checkpoint", newer, point=dict(point, label=" 동네·매물  찾기 ")).raise_for_status()
    pending = call("list").json()["pending"]
    assert [(p["id"], p["count"]) for p in pending] == [(older, 2), (distinct, 1)]
    assert datetime.fromisoformat(pending[0]["updatedAt"]) == clock.replace(minute=2)
    assert call("resume", pending[0]["id"]).json()["point"]["maruFlow"]["started"]
    assert call("resume", newer).is_success
    assert call("list").json()["pending"] == pending


def test_legacy_panel_keeps_unknown_times_and_groups_by_creation_order(memory, tmp_path):
    call, _, service, _ = memory
    path = tmp_path / "legacy.db"
    older, newer = str(uuid4()), str(uuid4())
    with sqlite3.connect(path) as db:
        db.execute("CREATE TABLE journey_tasks (owner TEXT, id TEXT, kind TEXT, point TEXT, PRIMARY KEY(owner,id))")
        for task in [older, newer]:
            db.execute("INSERT INTO journey_tasks VALUES (?,?,?,?)",
                       ("u", task, "homes", '{"kind":"homes","view":-1,"label":"매물 찾기"}'))
    service.store = StateStore(path)
    assert call("list").json()["pending"] == [
        {"id": newer, "kind": "homes", "label": "매물 찾기", "count": 2, "updatedAt": None}]
    call("checkpoint", older, point=dict(kind="homes", view=2, label="매물 찾기")).raise_for_status()
    service.store = StateStore(path)
    latest, = call("list").json()["pending"]
    assert latest["id"] == older and latest["updatedAt"] and latest["count"] == 2


def test_list_keeps_different_policy_combinations_and_kinds_separate(memory):
    call, _, _, _ = memory
    for key in ("p2", "p3"):
        call("checkpoint", str(uuid4()), point=dict(kind="policy", view=6, homeId="a", label="공간오피스텔",
             policies={"p1": "월세 지원", key: "지원금"})).raise_for_status()
    call("checkpoint", str(uuid4()), point=dict(kind="homes", view=2, label="월세 지원 외 1건")).raise_for_status()
    pending = call("list").json()["pending"]
    assert len(pending) == 3 and all(p["count"] == 1 for p in pending)


def test_same_policy_for_two_homes_has_separate_resume_points(memory):
    call, records, _, _ = memory
    tasks = {str(uuid4()): home for home in ["home-a", "home-b"]}
    for task, home in tasks.items():
        call("checkpoint", task, point=dict(kind="policy", view=6, homeId=home, label="기존 제목",
             area={"city": "부평구", "name": "갈산동"}, policies={"p1": "월세 지원"},
             questions={"p1": {"question": home}}, started=True)).raise_for_status()
    for response in (call("list"), call("lookup", query="월세 지원")):
        assert {i["id"]: i["homeId"] for i in response.json()["pending"]} == tasks
        assert all(i["region"] == "부평구 갈산동" and i["label"] == "월세 지원" for i in response.json()["pending"])
    for task, home in tasks.items():
        restored = call("resume", task).json()["point"]
        assert restored["homeId"] == home and restored["questions"]["p1"]["question"] == home
    first, second = tasks
    records["receipts"][first] = {"homeId": tasks[first], "ids": ["p1"]}
    records["policies"]["p1"] = "월세 지원"
    assert [i["id"] for i in call("list").json()["pending"]] == [second]


def test_saved_policy_recall_preserves_each_home_and_legacy_bookmarks(memory):
    call, records, _, _ = memory
    records["policies"] = {"p1": "p1", "old": "이사비"}
    receipt = {"ids": ["p1"], "titles": {"p1": "청년월세"}, "homeId": "a", "home": "세원빌딩"}
    records["receipts"] = {"first": receipt, "again": receipt, "other": dict(receipt, homeId="b", home="정광")}
    matches = call("lookup", query="청년월세").json()["saved"]
    assert {(item["homeId"], item["home"]) for item in matches} == {("a", "세원빌딩"), ("b", "정광")}
    assert len(matches) == 2
    assert call("lookup", query="정광").json()["saved"] == [next(i for i in matches if i["homeId"] == "b")]
    assert call("lookup", query="이사비").json()["saved"] == [{"kind": "policy", "id": "old", "title": "이사비"}]
    del records["policies"]["p1"]
    assert not call("lookup", query="청년월세").json()["saved"]


def test_same_task_cannot_switch_agents(memory):
    call, _, _, _ = memory
    task = str(uuid4())
    call("checkpoint", task, point=dict(kind="homes", view=2, label="집 비교")).raise_for_status()
    conflict = call("checkpoint", task, point=dict(kind="policy", view=6, label="정책"))
    assert conflict.status_code == 409
    assert call("resume", task).json()["point"]["kind"] == "homes"
