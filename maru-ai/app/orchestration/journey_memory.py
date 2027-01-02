"""사용자별 미완료 여정과 저장 영수증. 완료 행에는 재개 데이터가 남지 않는다."""
import json
import re
from datetime import UTC, datetime
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field

from .errors import CoordinationError


class TaskPoint(BaseModel):
    model_config = ConfigDict(extra="forbid")
    kind: Literal["homes", "policy"]
    label: str = Field(min_length=1, max_length=500)
    view: Literal[-1, 1, 2, 6]
    agentRequest: dict | None = None
    maruFlow: dict | None = None
    homeId: str | None = Field(None, max_length=128)
    pickedId: str | None = Field(None, max_length=128)
    batch: dict | None = None
    area: dict | None = None
    labels: list[str] = Field(default_factory=list)
    policies: dict[str, str] = Field(default_factory=dict, max_length=20)
    questions: dict = Field(default_factory=dict)
    started: bool = False


class MemoryCommand(BaseModel):
    model_config = ConfigDict(extra="forbid")
    action: Literal["checkpoint", "lookup", "list", "resume", "confirm"]
    taskId: UUID | None = None
    point: TaskPoint | None = None
    query: str = Field("", max_length=500)


def normalize(text):
    return "".join(text.casefold().split())


def matches(query, kind, labels):
    q = normalize(query)
    noun = r"(?:집|매물)" if kind == "homes" else r"(?:(?:주거)?지원)?정책"
    generic = re.fullmatch(r"(?:내가?|저장한|보던|이전|관심)*" + noun +
                           r"(?:을|를|좀|다시|찾기|찾아|보여|알려|추천|분석|검색|보기|이어가기|이어서|해|줘|주세요)*[.!?]*", q)
    return bool(q) and (generic is not None or any(
        normalize(label) in q or q in normalize(label) for label in labels if label))


def saved_in_mypage(task_id, point, homes, policies, receipts):
    if point.kind == "homes":
        return any(task_id in home.get("receiptIds", []) and home["id"] == point.pickedId for home in homes)
    receipt = receipts.get(task_id) or {}
    return (bool(point.policies) and bool(point.homeId) and receipt.get("homeId") == point.homeId
            and set(point.policies) == set(receipt.get("ids", [])) and point.policies.keys() <= policies.keys())


async def journey_memory(service, who, command):
    await service.gateway.authorize(who)
    owner, task = who.owner, str(command.taskId or "")
    all_tasks = command.action in ("lookup", "list")
    if not all_tasks and not task:
        raise CoordinationError("TASK_REQUIRED", 422)
    if command.action == "checkpoint":
        p = command.point
        if not p or (p.kind == "policy") != (p.view == 6):
            raise CoordinationError("INVALID_TASK_POINT", 422)
        payload = p.model_dump_json()
        if len(payload.encode()) > 65536:
            raise CoordinationError("TASK_TOO_LARGE", 413)
        with service.store._db() as db:
            # 같은 화면의 자동 재저장은 마지막 활동 시각을 바꾸지 않는다.
            db.execute("""INSERT INTO journey_tasks(owner,id,kind,point,updated_at) VALUES(?,?,?,?,?)
                ON CONFLICT(owner,id) DO UPDATE SET point=excluded.point, updated_at=excluded.updated_at
                WHERE journey_tasks.point IS NOT NULL AND journey_tasks.kind=excluded.kind
                  AND journey_tasks.point <> excluded.point""",
                       (owner, task, p.kind, payload, datetime.now(UTC).isoformat(timespec="microseconds")))
            row = db.execute("SELECT kind,point FROM journey_tasks WHERE owner=? AND id=?", (owner, task)).fetchone()
            if row["kind"] != p.kind:
                raise CoordinationError("INVALID_TASK_POINT", 409)
        return {"completed": row["point"] is None}

    # 인증된 Spring DB 재조회에 실패하면 아래 SQLite 트랜잭션까지 들어가지 않는다.
    homes, policies, receipts = await service.gateway.saved_journey_items(who)
    pending = []
    groups = {}
    completed_ids = []
    resume_point = None
    with service.store._db() as db:
        db.execute("BEGIN IMMEDIATE")
        query = "SELECT id,point,updated_at FROM journey_tasks WHERE owner=? AND point IS NOT NULL"
        rows = (db.execute(query + " ORDER BY updated_at DESC, rowid DESC", (owner,)) if all_tasks else
                db.execute(query + " AND id=?", (owner, task))).fetchall()
        for row in rows:
            id_, p = row["id"], TaskPoint.model_validate_json(row["point"])
            if saved_in_mypage(id_, p, homes, policies, receipts):
                db.execute("UPDATE journey_tasks SET point=NULL WHERE owner=? AND id=?", (owner, id_))
                completed_ids.append(id_)
            elif command.action == "resume":
                resume_point = json.loads(row["point"])
            elif command.action == "list" or matches(command.query, p.kind, [p.label, *p.labels, *p.policies.values()]):
                item = {"id": id_, "kind": p.kind, "label": p.label}
                if p.kind == "policy" and p.homeId:
                    item["homeId"] = p.homeId
                    area = p.area or {}
                    item["region"] = " ".join(str(area[k]) for k in ("city", "name") if area.get(k))
                    if p.policies:
                        titles = list(p.policies.values())
                        item["label"] = titles[0] if len(titles) == 1 else f"{titles[0]} 외 {len(titles) - 1}건"
                if command.action == "list":
                    # 최신 미완료 작업만 대표로 보여 주되, 매물과 정책 조합별 재개 지점은 구분한다.
                    home = p.homeId if p.kind == "policy" else p.pickedId
                    key = (p.kind, normalize(item["label"]), home, frozenset(p.policies))
                    if key in groups:
                        groups[key]["count"] += 1
                        continue
                    item.update(updatedAt=row["updated_at"], count=1)
                    groups[key] = item
                pending.append(item)
        if command.action == "confirm":
            row = db.execute("SELECT point FROM journey_tasks WHERE owner=? AND id=?", (owner, task)).fetchone()
            return {"completed": bool(row and row[0] is None)}
    if command.action == "list":
        # 첫 화면에는 목록만 전달하고, 전체 재개 지점은 사용자가 선택한 뒤에 읽는다.
        return {"pending": pending, "completedIds": completed_ids}
    if command.action == "resume":
        if resume_point is None:
            raise CoordinationError("TASK_NOT_PENDING", 409)
        return {"point": resume_point}
    saved = [{k: h.get(k) for k in ("kind", "id", "title", "region", "deposit", "rent")}
             for h in homes if matches(command.query, "homes", [h["title"]])]
    # 북마크는 정책별 하나지만 저장 영수증은 매물별이다. 같은 매물의 재저장만 합친다.
    by_home = {}
    linked = set()
    for receipt in receipts.values():
        home_id = receipt.get("homeId")
        if not home_id:
            continue
        for key in receipt.get("ids", []):
            if key not in policies:
                continue
            item = dict(policies[key], homeId=home_id, home=receipt.get("home"))
            if item["title"] == key:
                item["title"] = (receipt.get("titles") or {}).get(key) or key
            linked.add(key)
            if matches(command.query, "policy", [item["title"], item["home"]]):
                by_home[key, home_id] = item
    saved.extend(by_home.values())
    saved.extend(v for key, v in policies.items() if key not in linked and matches(command.query, "policy", [v["title"]]))
    return {"pending": pending, "saved": saved, "completedIds": completed_ids}
