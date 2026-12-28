# FastAPI 진입점이다. 인증과 요청 제한을 적용한 뒤 총괄 서비스로 연결한다.
import hmac
import os
import sqlite3
from uuid import UUID

from fastapi import Depends, FastAPI, Header, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse

from app.orchestration.property_integration import PropertyRegistry, property_registry
from journey_agent.preference_routes import create_preference_router
from journey_agent.ranking_routes import create_ranking_router

from app.orchestration.agents import AgentRegistry
from app.orchestration.errors import CoordinationError
from app.orchestration.gateway import Principal, SpringGateway
from app.orchestration.first_stage import FirstStagePreparation, prepare_first_stage
from app.orchestration.interpreter import HybridInterpreter, OpenAIInterpreter, RuleInterpreter
from app.orchestration.models import Agent, Reply, Turn
from app.orchestration.service import Orchestrator
from app.orchestration.store import StateStore
from app.graph.workflow import graph
from app.schemas.contracts import RunRequest, RunResponse


def is_sqlite_locked(error: sqlite3.OperationalError) -> bool:
    code = getattr(error, "sqlite_errorcode", None)
    # 확장 오류 코드에서도 기본 오류 코드를 확인해 잠금만 구분한다.
    return isinstance(code, int) and (code & 0xFF) in (sqlite3.SQLITE_BUSY, sqlite3.SQLITE_LOCKED)


def create_app(orchestrator=None, *, service_token=None, testing=False, property_agents=None):
    # 테스트에서 전달한 총괄 객체와 운영 환경의 설정을 구분한다.
    application = FastAPI(title="MOAON Maru Coordinator", version="1.0.0")
    token = service_token if service_token is not None else os.environ.get("MARU_SERVICE_TOKEN", "")
    # 테스트 에이전트가 운영 앱에 주입되지 않도록 앱 생성 단계에서 차단한다.
    if orchestrator is not None and orchestrator.agents.testing and not testing:
        raise ValueError("Test registry cannot be mounted in production")
    # 운영 매물 검색에는 지역 검증 등록부가 필요하다.
    if (orchestrator is not None and not testing and Agent.PROPERTY in orchestrator.agents.adapters
            and not isinstance(orchestrator.agents, PropertyRegistry)):
        raise ValueError("Property agents require region validation")
    # 별도 등록부를 주입할 때 기존 총괄과 중복되지 않는지 검사한다.
    if property_agents is not None:
        # 총괄 객체와 등록부를 동시에 지정하면 설정 출처가 모호해진다.
        if orchestrator is not None or not isinstance(property_agents, AgentRegistry):
            raise ValueError("Provide either an orchestrator or an agent registry")
        # 운영 앱에 테스트 등록부나 테스트 전용 호출기가 들어가지 않게 한다.
        if not testing and (property_agents.testing or any(a.test_only for a in property_agents.adapters.values())):
            raise ValueError("Test registry cannot be mounted in production")
        # 매물 에이전트를 쓸 때 지역 검증을 빠뜨리지 않도록 한다.
        if Agent.PROPERTY in property_agents.adapters and not isinstance(property_agents, PropertyRegistry):
            raise ValueError("Property agents require region validation")
    application.state.coordinator = orchestrator
    application.include_router(create_preference_router(token))

    @application.middleware("http")
    async def limit_request(request: Request, call_next):
        # 내부 POST 요청의 길이와 본문 크기를 확인한다.
        if request.url.path.startswith("/internal/ai/") and request.method == "POST":
            try:
                length = int(request.headers.get("content-length", "-1"))
            except ValueError:
                length = -1
            # 본문 길이를 확인할 수 없는 내부 요청은 크기 제한을 우회할 수 있어 거부한다.
            if length < 0 or request.headers.get("transfer-encoding"):
                return JSONResponse({"error_code": "CONTENT_LENGTH_REQUIRED"}, status_code=411)
            # 선언된 요청 크기가 제한보다 크면 본문을 읽기 전에 거부한다.
            if length > 16 * 1024:
                return JSONResponse({"error_code": "REQUEST_TOO_LARGE"}, status_code=413)
            # 실제 본문도 확인해 잘못 선언된 크기로 제한을 넘지 못하게 한다.
            if len(await request.body()) > 16 * 1024:
                return JSONResponse({"error_code": "REQUEST_TOO_LARGE"}, status_code=413)
        return await call_next(request)

    @application.exception_handler(CoordinationError)
    async def coordination_error(request, error):
        return JSONResponse({"error_code": error.code, "retryable": error.retryable}, status_code=error.status)

    @application.exception_handler(sqlite3.OperationalError)
    async def sqlite_operational_error(request, error):
        # 일시적인 DB 잠금과 그 밖의 저장소 오류를 구분한다.
        if is_sqlite_locked(error):
            return JSONResponse({"error_code": "STATE_STORE_BUSY", "retryable": True}, status_code=503)
        return JSONResponse({"error_code": "INTERNAL_ERROR", "retryable": False}, status_code=500)

    @application.exception_handler(RequestValidationError)
    async def invalid_request(request, error):
        # 입력값에는 민감한 메시지나 헤더가 있을 수 있으므로 오류 위치만 반환한다.
        return JSONResponse({"error_code": "INVALID_REQUEST", "fields": [".".join(map(str, item["loc"])) for item in error.errors()]}, status_code=422)

    @application.exception_handler(Exception)
    async def internal_error(request, error):
        return JSONResponse({"error_code": "INTERNAL_ERROR", "retryable": False}, status_code=500)

    def principal(authorization: str = Header(default=""),
                  x_authenticated_user: str = Header(default=""),
                  x_user_authorization: str = Header(default="")):
        # 서버 간 토큰과 사용자 식별자를 검사하고 사용자 인증 정보는 Spring 확인에 전달한다.
        # 서비스 간 인증 토큰이 설정되지 않았으면 내부 API를 열지 않는다.
        if len(token) < 32:
            raise CoordinationError("SERVICE_NOT_CONFIGURED", 503)
        # 전달받은 서비스 토큰이 설정값과 일치하는지 비교한다.
        if not hmac.compare_digest(authorization.encode(), ("Bearer " + token).encode()):
            raise CoordinationError("SERVICE_AUTH_REQUIRED", 401)
        # 사용자 식별자가 없거나 비정상적이면 사용자 맥락을 만들지 않는다.
        if not x_authenticated_user or len(x_authenticated_user) > 128 or any(ord(char) < 32 for char in x_authenticated_user):
            raise CoordinationError("USER_CONTEXT_REQUIRED", 401)
        return Principal(x_authenticated_user, x_user_authorization)

    application.include_router(create_ranking_router(principal))

    def coordinator():
        # 첫 요청에서 저장소와 Spring 클라이언트를 준비하고 이후에는 재사용한다.
        # 첫 요청에서만 총괄을 초기화하고 이후 같은 인스턴스를 재사용한다.
        if application.state.coordinator is None:
            path, spring = os.environ.get("MARU_STATE_DB"), os.environ.get("MARU_SPRING_ORIGIN")
            # 필수 저장소와 Spring 주소가 빠지면 부분 설정으로 시작하지 않는다.
            if not path or not spring:
                raise CoordinationError("SERVICE_NOT_CONFIGURED", 503)
            interpreter = HybridInterpreter(OpenAIInterpreter(os.environ["OPENAI_API_KEY"], os.environ.get("MOAON_OPENAI_MODEL", "gpt-4.1-mini"))) if os.environ.get("OPENAI_API_KEY") else RuleInterpreter()
            try:
                agents = property_agents if property_agents is not None else property_registry()
                if property_agents is None and os.getenv("MARU_POLICY_ENABLED") == "1":
                    from policy_agent.matching import region_from_address
                    from policy_agent.service import policy_adapter
                    agents.adapters[Agent.POLICY] = policy_adapter(spring)
                    gateway = SpringGateway(spring, address_region=region_from_address)
                else:
                    gateway = SpringGateway(spring)
                application.state.coordinator = Orchestrator(StateStore(path), gateway, interpreter, agents)
            except sqlite3.OperationalError as error:
                # DB 잠금은 일시적 오류로 분류하고 다른 저장소 오류와 구분한다.
                if is_sqlite_locked(error):
                    raise
                raise CoordinationError("SERVICE_NOT_CONFIGURED", 503) from None
            except (ValueError, OSError, sqlite3.Error):
                raise CoordinationError("SERVICE_NOT_CONFIGURED", 503) from None
        return application.state.coordinator

    @application.get("/health")
    def health():
        return {"status": "ok"}

    @application.post("/internal/ai/run", response_model=RunResponse)
    def run(req: RunRequest):
        # 기존 요청 형식을 유지하되 연결되지 않은 에이전트를 성공으로 꾸미지 않는다.
        state = graph.invoke(req.model_dump(), config={"recursion_limit": 5})
        return RunResponse(**state)

    @application.post("/internal/ai/v1/conversations")
    async def create_conversation(who: Principal = Depends(principal), service=Depends(coordinator)):
        # Spring에서 사용자를 확인한 뒤 대화 상태를 생성한다.
        await service.gateway.authorize(who)
        import asyncio
        state = await asyncio.to_thread(service.store.create, who.owner)
        return {"conversation_id": state.id, "revision": state.revision}

    @application.get("/internal/ai/v1/conversations/{conversation_id}")
    async def conversation(conversation_id: UUID, who: Principal = Depends(principal), service=Depends(coordinator)):
        # 해당 사용자의 대화와 현재 조건을 복원한다.
        state = await service.restore(who, conversation_id)
        return {"conversation_id": state.id, "revision": state.revision, "condition_version": state.condition_version,
                "stage": state.stage, "conditions": state.conditions.model_dump(mode="json", exclude_none=True),
                "pending_confirmation": state.pending_conditions is not None}

    @application.get("/internal/ai/v1/first-stage-preparation", response_model=FirstStagePreparation)
    async def first_stage_preparation(response: Response, who: Principal = Depends(principal), service=Depends(coordinator)):
        # 항상 인증된 최신 온보딩 상태를 읽는다. 결과를 저장하거나 에이전트를 호출하지 않는다.
        response.headers["Cache-Control"] = "no-store"
        return prepare_first_stage(await service._context(who))

    @application.post("/internal/ai/v1/conversations/{conversation_id}/turns", response_model=Reply)
    async def turn(conversation_id: UUID, body: Turn, who: Principal = Depends(principal), service=Depends(coordinator)):
        # 한 번의 사용자 입력을 총괄 서비스에 전달한다.
        return await service.turn(who, conversation_id, body)

    return application


app = create_app()
