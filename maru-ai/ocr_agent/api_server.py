"""학원 SSH 터널 안에서 실행하는 단일 GPU 계약서 추론 API."""
import os
import secrets
from collections.abc import Callable
from contextlib import asynccontextmanager
from threading import Lock

from fastapi import FastAPI, HTTPException, Request
from starlette.concurrency import run_in_threadpool
from starlette.responses import JSONResponse

from .converter import lease_messages
from .risk_analyzer import LEASE_PATH, LeaseRequest, authorization, parse_finding

Predict = Callable[[list[dict[str, str]]], str]


def create_app(*, token: str | None = None, predict: Predict | None = None) -> FastAPI:
    expected = authorization(token if token is not None else os.environ.get("MOAON_LEASE_API_TOKEN", ""))
    busy = Lock()

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        if predict is None:
            from .qwen_runtime import load_predictor

            app.state.predict = load_predictor()
        else:
            app.state.predict = predict
        try:
            yield
        finally:
            del app.state.predict

    app = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)

    def run_once(payload: LeaseRequest):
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

    @app.post(LEASE_PATH)
    async def analyze(request: Request):
        auth = request.headers.getlist("authorization")
        if len(auth) != 1 or not secrets.compare_digest(auth[0].encode(), expected.encode()):
            raise HTTPException(401, "UNAUTHORIZED")
        if request.headers.get("content-type", "").partition(";")[0].strip().lower() != "application/json":
            raise HTTPException(415, "JSON_REQUIRED")
        body = bytearray()
        async for chunk in request.stream():
            if len(body) + len(chunk) > 32 * 1024:
                raise HTTPException(413, "INPUT_TOO_LARGE")
            body.extend(chunk)
        try:
            payload = LeaseRequest.model_validate_json(body)
        except ValueError:
            # FastAPI 기본 검증 오류에는 요청 원문이 포함될 수 있다.
            raise HTTPException(422, "INVALID_LEASE") from None
        result = await run_in_threadpool(run_once, payload)
        return JSONResponse({"findings": [result.model_dump()]}, headers={"Cache-Control": "no-store"})

    return app
