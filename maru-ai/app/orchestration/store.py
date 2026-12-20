"""AI conversation metadata only. Never writes Spring's business data."""
import json
import sqlite3
import time
from contextlib import contextmanager
from dataclasses import dataclass
from pathlib import Path
from uuid import UUID, uuid4

from .errors import CoordinationError
from .models import Conversation, Reply


@dataclass(frozen=True)
class SavedReply:
    reply: Reply
    context_fingerprint: str = ""


class StateStore:
    def __init__(self, path: str | Path, lease_seconds: float = 35):
        self.path = str(path)
        self.lease_seconds = lease_seconds
        with self._db() as db:
            db.executescript("""
                CREATE TABLE IF NOT EXISTS conversations (
                    id TEXT PRIMARY KEY, owner TEXT NOT NULL, state TEXT NOT NULL,
                    generation INTEGER NOT NULL DEFAULT 0, lease REAL NOT NULL DEFAULT 0);
                CREATE TABLE IF NOT EXISTS requests (
                    conversation TEXT NOT NULL, request TEXT NOT NULL, digest TEXT NOT NULL,
                    started REAL NOT NULL, response TEXT,
                    PRIMARY KEY(conversation, request));
                CREATE INDEX IF NOT EXISTS conversations_owner ON conversations(owner);
            """)

    @contextmanager
    def _db(self):
        db = sqlite3.connect(self.path, timeout=2)
        db.row_factory = sqlite3.Row
        try:
            yield db
            db.commit()
        except BaseException:
            db.rollback()
            raise
        finally:
            db.close()

    def create(self, owner: str) -> Conversation:
        state = Conversation(id=uuid4())
        with self._db() as db:
            db.execute("BEGIN IMMEDIATE")
            if db.execute("SELECT count(*) FROM conversations WHERE owner=?", (owner,)).fetchone()[0] >= 100:
                raise CoordinationError("CONVERSATION_LIMIT", 429)
            db.execute("INSERT INTO conversations(id, owner, state) VALUES (?, ?, ?)", (str(state.id), owner, state.model_dump_json()))
        return state

    def read(self, owner: str, conversation: UUID) -> Conversation:
        with self._db() as db:
            row = db.execute("SELECT state FROM conversations WHERE id=? AND owner=?", (str(conversation), owner)).fetchone()
        if row is None:
            raise CoordinationError("CONVERSATION_NOT_FOUND", 404)
        return Conversation.model_validate_json(row[0])

    def claim(self, owner: str, conversation: UUID, request: UUID, revision: int, digest: str):
        now = time.time()
        with self._db() as db:
            db.execute("BEGIN IMMEDIATE")
            row = db.execute("SELECT * FROM conversations WHERE id=? AND owner=?", (str(conversation), owner)).fetchone()
            if row is None:
                raise CoordinationError("CONVERSATION_NOT_FOUND", 404)
            previous = db.execute("SELECT * FROM requests WHERE conversation=? AND request=?", (str(conversation), str(request))).fetchone()
            if previous:
                if previous["digest"] != digest:
                    raise CoordinationError("REQUEST_ID_REUSED", 409)
                if previous["response"]:
                    saved = json.loads(previous["response"])
                    if "reply" in saved:
                        return SavedReply(Reply.model_validate(saved["reply"]), saved.get("context_fingerprint", ""))
                    # Old receipts have no provenance and cannot be safely replayed.
                    return SavedReply(Reply.model_validate(saved))
            state = Conversation.model_validate_json(row["state"])
            if state.revision != revision:
                raise CoordinationError("REVISION_CONFLICT", 409)
            if db.execute("SELECT count(*) FROM conversations WHERE owner=? AND lease>?", (owner, now)).fetchone()[0]:
                raise CoordinationError("USER_BUSY", 409, True)
            if db.execute("SELECT count(*) FROM conversations WHERE lease>?", (now,)).fetchone()[0] >= 4:
                raise CoordinationError("SERVER_BUSY", 429, True)
            count = db.execute("SELECT count(*) FROM requests r JOIN conversations c ON c.id=r.conversation WHERE c.owner=? AND r.started>?", (owner, now-60)).fetchone()[0]
            if count >= 10:
                raise CoordinationError("RATE_LIMITED", 429, True)
            if db.execute("SELECT count(*) FROM requests WHERE conversation=?", (str(conversation),)).fetchone()[0] >= 1000:
                raise CoordinationError("CONVERSATION_REQUEST_LIMIT", 429)
            generation = row["generation"] + 1
            db.execute("UPDATE conversations SET generation=?, lease=? WHERE id=? AND owner=?", (generation, now+self.lease_seconds, str(conversation), owner))
            db.execute("INSERT INTO requests(conversation, request, digest, started) VALUES (?, ?, ?, ?) ON CONFLICT(conversation, request) DO UPDATE SET started=excluded.started", (str(conversation), str(request), digest, now))
            return state, generation

    def finish(self, owner: str, state: Conversation, request: UUID, generation: int, reply: Reply, context_fingerprint: str = ""):
        serialized = state.model_dump_json()
        # Limits are checked before persistence as well as on external responses.
        if len(serialized.encode()) > 128 * 1024:
            raise CoordinationError("STATE_TOO_LARGE", 413)
        with self._db() as db:
            db.execute("BEGIN IMMEDIATE")
            changed = db.execute("UPDATE conversations SET state=?, lease=0 WHERE id=? AND owner=? AND generation=? AND lease>?", (serialized, str(state.id), owner, generation, time.time())).rowcount
            if not changed:
                raise CoordinationError("STALE_EXECUTION", 409)
            saved = json.dumps({"reply": reply.model_dump(mode="json"), "context_fingerprint": context_fingerprint}, ensure_ascii=False)
            db.execute("UPDATE requests SET response=? WHERE conversation=? AND request=?", (saved, str(state.id), str(request)))

    def release(self, owner: str, conversation: UUID, generation: int):
        with self._db() as db:
            db.execute("UPDATE conversations SET lease=0 WHERE id=? AND owner=? AND generation=?", (str(conversation), owner, generation))
