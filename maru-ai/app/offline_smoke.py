# 가짜 의존성과 임시 SQLite로 총괄 API의 기본 흐름을 점검한다.
"""Synthetic in-process smoke check; this is not a deployment readiness probe."""

import asyncio
import json
import tempfile
from pathlib import Path
from uuid import uuid4

import httpx

from app.main import create_app
from app.orchestration.agents import AgentRegistry
from app.orchestration.errors import CoordinationError
from app.orchestration.models import BroadRegion, Conditions, Context, Intent, Interpretation
from app.orchestration.service import Orchestrator
from app.orchestration.store import StateStore


class _Gateway:
    async def authorize(self, principal):
        # 가상 사용자와 가상 토큰만 허용해 소유권 검사를 재현한다.
        if principal.owner not in {"alice", "bob"} or principal.user_authorization != "Bearer offline-user":
            raise CoordinationError("USER_AUTH_REJECTED", 403)

    async def snapshot(self, principal):
        # 실제 게이트웨이처럼 스냅샷마다 사용자 인증을 확인한다.
        await self.authorize(principal)
        return Context(conditions=Conditions(region="test-region", deposit_won=1, lease_type="JEONSE",
                                             workplace="private-workplace", max_commute_minutes=30),
                       work_region=BroadRegion(sido="경기도", sigungu="광명시"))


class _Interpreter:
    async def interpret(self, message, conditions, *, income_consent=False):
        return Interpretation(intent=Intent.PROPERTY_SEARCH if message == "property" else Intent.CHAT)


class _FailedCheck(Exception):
    pass


async def run_smoke(*, scratch_root=None):
    """Exercise the app against a fresh temporary database and synthetic dependencies."""
    checks = {}

    def require(name, condition):
        checks[name] = "ok" if condition else "failed"
        # 각 점검이 실패하면 후속 결과를 성공으로 보고하지 않고 중단한다.
        if not condition:
            raise _FailedCheck(name)

    token = "offline-token-" + "x" * 32
    headers = {"Authorization": "Bearer " + token, "X-Authenticated-User": "alice",
               "X-User-Authorization": "Bearer offline-user"}
    try:
        with tempfile.TemporaryDirectory(prefix="maru-offline-", dir=scratch_root) as directory:
            db = Path(directory) / "state.sqlite"

            def application():
                service = Orchestrator(StateStore(db), _Gateway(), _Interpreter(), AgentRegistry())
                return create_app(service, service_token=token)

            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=application()),
                                         base_url="http://offline.invalid", trust_env=False) as client:
                health = await client.get("/health")
                require("health", health.status_code == 200 and health.json() == {"status": "ok"})
                denied = await client.post("/internal/ai/v1/conversations")
                require("service_auth", denied.status_code == 401)
                preparation = await client.get("/internal/ai/v1/first-stage-preparation", headers=headers)
                prepared = preparation.json()
                require("first_stage_preparation", preparation.status_code == 200
                        and preparation.headers.get("cache-control") == "no-store"
                        and prepared.get("status") == "ready"
                        and prepared.get("candidates") == [{"sido": "경기도", "sigungu": "광명시"}]
                        and prepared.get("housing_conditions", {}).get("deposit_won") == 1
                        and "private-workplace" not in preparation.text
                        and "max_commute_minutes" not in preparation.text)
                denied_preparation = await client.get("/internal/ai/v1/first-stage-preparation",
                                                      headers=headers | {"X-User-Authorization": "Bearer wrong"})
                require("first_stage_user_auth", denied_preparation.status_code == 403)
                created = await client.post("/internal/ai/v1/conversations", headers=headers)
                require("create", created.status_code == 200 and created.json().get("revision") == 0)
                conversation = created.json()["conversation_id"]
                path = f"/internal/ai/v1/conversations/{conversation}"
                other = await client.get(path, headers=headers | {"X-Authenticated-User": "bob"})
                require("owner_isolation", other.status_code == 404)
                turn = await client.post(path + "/turns", headers=headers,
                                         json={"request_id": str(uuid4()), "expected_revision": 0, "message": "hello"})
                require("turn", turn.status_code == 200 and turn.json().get("status") == "ok"
                        and turn.json().get("revision") == 1)

            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=application()),
                                         base_url="http://offline.invalid", trust_env=False) as client:
                restored = await client.get(path, headers=headers)
                require("restart_restore", restored.status_code == 200 and restored.json().get("revision") == 1)
                missing = await client.post(path + "/turns", headers=headers,
                                            json={"request_id": str(uuid4()), "expected_revision": 1, "message": "property"})
                require("unregistered_agent", missing.status_code == 200 and missing.json().get("status") == "error"
                        and missing.json().get("error_code") == "AGENT_UNAVAILABLE")
    except _FailedCheck:
        return {"status": "failed", "scope": "synthetic_local_only", "checks": checks}
    return {"status": "ok", "scope": "synthetic_local_only", "checks": checks}


def main() -> int:
    try:
        result = asyncio.run(run_smoke())
    except Exception:
        result = {"status": "failed", "scope": "synthetic_local_only", "checks": {"execution": "failed"}}
    print(json.dumps(result, ensure_ascii=True, sort_keys=True))
    return 0 if result["status"] == "ok" else 1


# 모듈을 직접 실행할 때만 명령행 점검을 시작한다.
if __name__ == "__main__":
    raise SystemExit(main())
