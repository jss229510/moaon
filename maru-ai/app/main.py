import hmac
import os
import sqlite3
from uuid import UUID

from fastapi import Depends, FastAPI, Header, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse

from app.orchestration.agents import AgentRegistry
from app.orchestration.errors import CoordinationError
from app.orchestration.gateway import Principal, SpringGateway
from app.orchestration.interpreter import HybridInterpreter, OpenAIInterpreter, RuleInterpreter
from app.orchestration.models import Reply, Turn
from app.orchestration.service import Orchestrator
from app.orchestration.store import StateStore
from app.graph.workflow import graph
from app.schemas.contracts import RunRequest, RunResponse


def create_app(orchestrator=None, *, service_token=None, testing=False):
    application = FastAPI(title="MOAON Maru Coordinator", version="1.0.0")
    token = service_token if service_token is not None else os.environ.get("MARU_SERVICE_TOKEN", "")
    if orchestrator is not None and orchestrator.agents.testing and not testing:
        raise ValueError("Test registry cannot be mounted in production")
    application.state.coordinator = orchestrator

    @application.middleware("http")
    async def limit_request(request: Request, call_next):
        if request.url.path.startswith("/internal/ai/") and request.method == "POST":
            try:
                length = int(request.headers.get("content-length", "-1"))
            except ValueError:
                length = -1
            if length < 0 or request.headers.get("transfer-encoding"):
                return JSONResponse({"error_code": "CONTENT_LENGTH_REQUIRED"}, status_code=411)
            if length > 16 * 1024:
                return JSONResponse({"error_code": "REQUEST_TOO_LARGE"}, status_code=413)
            if len(await request.body()) > 16 * 1024:
                return JSONResponse({"error_code": "REQUEST_TOO_LARGE"}, status_code=413)
        return await call_next(request)

    @application.exception_handler(CoordinationError)
    async def coordination_error(request, error):
        return JSONResponse({"error_code": error.code, "retryable": error.retryable}, status_code=error.status)

    @application.exception_handler(RequestValidationError)
    async def invalid_request(request, error):
        # Pydantic input values may include sensitive messages or headers. Never echo them.
        return JSONResponse({"error_code": "INVALID_REQUEST", "fields": [".".join(map(str, item["loc"])) for item in error.errors()]}, status_code=422)

    @application.exception_handler(Exception)
    async def internal_error(request, error):
        return JSONResponse({"error_code": "INTERNAL_ERROR", "retryable": False}, status_code=500)

    def principal(authorization: str = Header(default=""),
                  x_authenticated_user: str = Header(default=""),
                  x_user_authorization: str = Header(default="")):
        if len(token) < 32:
            raise CoordinationError("SERVICE_NOT_CONFIGURED", 503)
        if not hmac.compare_digest(authorization.encode(), ("Bearer " + token).encode()):
            raise CoordinationError("SERVICE_AUTH_REQUIRED", 401)
        if not x_authenticated_user or len(x_authenticated_user) > 128 or any(ord(char) < 32 for char in x_authenticated_user):
            raise CoordinationError("USER_CONTEXT_REQUIRED", 401)
        return Principal(x_authenticated_user, x_user_authorization)

    def coordinator():
        if application.state.coordinator is None:
            path, spring = os.environ.get("MARU_STATE_DB"), os.environ.get("MARU_SPRING_ORIGIN")
            if not path or not spring:
                raise CoordinationError("SERVICE_NOT_CONFIGURED", 503)
            interpreter = HybridInterpreter(OpenAIInterpreter(os.environ["OPENAI_API_KEY"], os.environ.get("MOAON_OPENAI_MODEL", "gpt-4.1-mini"))) if os.environ.get("OPENAI_API_KEY") else RuleInterpreter()
            try:
                application.state.coordinator = Orchestrator(StateStore(path), SpringGateway(spring), interpreter, AgentRegistry())
            except (ValueError, OSError, sqlite3.Error):
                raise CoordinationError("SERVICE_NOT_CONFIGURED", 503) from None
        return application.state.coordinator

    @application.get("/health")
    def health():
        return {"status": "ok"}

    @application.post("/internal/ai/run", response_model=RunResponse)
    def run(req: RunRequest):
        # Compatibility endpoint: same DTO, unavailable instead of fabricated success.
        state = graph.invoke(req.model_dump(), config={"recursion_limit": 5})
        return RunResponse(**state)

    @application.post("/internal/ai/v1/conversations")
    async def create_conversation(who: Principal = Depends(principal), service=Depends(coordinator)):
        await service.gateway.authorize(who)
        import asyncio
        state = await asyncio.to_thread(service.store.create, who.owner)
        return {"conversation_id": state.id, "revision": state.revision}

    @application.get("/internal/ai/v1/conversations/{conversation_id}")
    async def conversation(conversation_id: UUID, who: Principal = Depends(principal), service=Depends(coordinator)):
        state = await service.restore(who, conversation_id)
        return {"conversation_id": state.id, "revision": state.revision, "condition_version": state.condition_version,
                "stage": state.stage, "conditions": state.conditions.model_dump(mode="json", exclude_none=True),
                "pending_confirmation": state.pending_conditions is not None}

    @application.post("/internal/ai/v1/conversations/{conversation_id}/turns", response_model=Reply)
    async def turn(conversation_id: UUID, body: Turn, who: Principal = Depends(principal), service=Depends(coordinator)):
        return await service.turn(who, conversation_id, body)

    return application


app = create_app()
