"""학원 SSH 터널 안에서 실행하는 단일 GPU 계약서 추론 API."""
import asyncio
import os
import secrets
import signal
import time
from collections.abc import Callable
from contextlib import asynccontextmanager
from threading import Lock

from fastapi import FastAPI, HTTPException, Request
from starlette.concurrency import run_in_threadpool
from starlette.responses import JSONResponse, Response

from .converter import lease_messages
from .lease_control import ACTIVITY, WARMUP
from .risk_analyzer import LEASE_PATH, REQUEST, DocumentRequest, authorization, parse_finding

Predict = Callable[[list[dict[str, str]]], str]
IDLE_SECONDS = 30 * 60


def _begin_shutdown() -> bool:
    """전용 Linux Uvicorn에서만 호출한다. 다른 세션이 요청 중이면 종료를 보류한다."""
    import fcntl

    fd = os.open(ACTIVITY, os.O_CREAT | os.O_WRONLY, 0o600)
    try:
        fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        os.close(fd)
        return False
    except BaseException:
        os.close(fd)
        raise
    # 종료 중인 소켓으로 새 자동 요청이 들어오지 않도록 프로세스 종료까지 잠금을 유지한다.
    signal.raise_signal(signal.SIGTERM)
    return True


class _IdleShutdown:
    def __init__(self):
        self.last_finished = time.monotonic()
        self.pending = 0
        self.draining = False

    def check(self, busy: Lock):
        if (not self.draining and not self.pending and not busy.locked()
                and time.monotonic() - self.last_finished >= IDLE_SECONDS):
            self.draining = _begin_shutdown()

    async def watch(self, busy: Lock):
        while not self.draining:
            await asyncio.sleep(10)
            self.check(busy)


def create_app(*, token: str | None = None, predict: Predict | None = None) -> FastAPI:
    expected = authorization(token if token is not None else os.environ.get("MOAON_LEASE_API_TOKEN", ""))
    busy = Lock()
    managed = predict is None and os.environ.get("MOAON_LEASE_MANAGED") == "1"

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        if managed and (os.name != "posix" or not callable(signal.getsignal(signal.SIGTERM))):
            raise RuntimeError("Managed mode requires a dedicated server with graceful shutdown")
        if predict is None:
            from .qwen_runtime import load_predictor

            app.state.predict = load_predictor()
        else:
            app.state.predict = predict
        app.state.idle = _IdleShutdown()
        watcher = asyncio.create_task(app.state.idle.watch(busy)) if managed else None
        try:
            yield
        finally:
            if watcher:
                watcher.cancel()
                await asyncio.gather(watcher, return_exceptions=True)
            del app.state.predict

    app = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)

    def run_once(payload: DocumentRequest):
        # 잠금은 실제 GPU 작업이 끝날 때 해제한다. HTTP 연결이 먼저 끊길 수 있다.
        if not busy.acquire(blocking=False):
            raise HTTPException(503, "MODEL_BUSY")
        try:
            messages = lease_messages(payload.model_dump(exclude_unset=True))
            try:
                raw = app.state.predict(messages)
            except OverflowError:
                raise HTTPException(413, "PROMPT_TOO_LONG") from None
            except Exception:
                raise HTTPException(503, "MODEL_UNAVAILABLE") from None
            try:
                return parse_finding(raw, payload)
            except ValueError:
                raise HTTPException(502, "INVALID_MODEL_OUTPUT") from None
        finally:
            busy.release()

    def require_auth(request: Request):
        auth = request.headers.getlist("authorization")
        if len(auth) != 1 or not secrets.compare_digest(auth[0].encode(), expected.encode()):
            raise HTTPException(401, "UNAUTHORIZED")

    @app.post(WARMUP)
    async def warmup(request: Request):
        require_auth(request)
        idle = app.state.idle
        if not managed or idle.draining:
            raise HTTPException(409, "WARMUP_UNAVAILABLE")
        # 모델 로딩은 lifespan에서 끝났다. 발표 예열은 추론 없이 유휴 시간만 갱신한다.
        idle.last_finished = time.monotonic()
        return Response(status_code=204)

    @app.post(LEASE_PATH)
    async def analyze(request: Request):
        require_auth(request)
        if request.headers.get("content-type", "").partition(";")[0].strip().lower() != "application/json":
            raise HTTPException(415, "JSON_REQUIRED")
        body = bytearray()
        async for chunk in request.stream():
            if len(body) + len(chunk) > 32 * 1024:
                raise HTTPException(413, "INPUT_TOO_LARGE")
            body.extend(chunk)
        try:
            payload = REQUEST.validate_json(bytes(body))
        except ValueError:
            # FastAPI 기본 검증 오류에는 요청 원문이 포함될 수 있다.
            raise HTTPException(422, "INVALID_LEASE") from None
        # 인증 확인이나 빈 JSON으로는 유휴 시간이 연장되지 않는다.
        idle = app.state.idle
        if idle.draining:
            raise HTTPException(503, "MODEL_UNAVAILABLE")
        idle.pending += 1
        try:
            result = await run_in_threadpool(run_once, payload)
        finally:
            idle.pending -= 1
            idle.last_finished = time.monotonic()
        return JSONResponse({"findings": [result.model_dump()]}, headers={"Cache-Control": "no-store"})

    return app
