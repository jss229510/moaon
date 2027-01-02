# FastAPI 진입점이다. 인증과 요청 제한을 적용한 뒤 총괄 서비스로 연결한다.
import hmac
import asyncio
import os
import sqlite3
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor
from contextlib import asynccontextmanager
from typing import Annotated, Literal
from uuid import UUID

import httpx
from fastapi import Depends, FastAPI, Header, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field, StringConstraints, ValidationError, model_validator

from app.orchestration.property_integration import PropertyRegistry, property_registry
from journey_agent.preference_routes import create_preference_router
from policy_agent.matching import region_from_address
from app.orchestration.direct_listings import direct_listings
from journey_agent.direct_listings import ListingQuery
from journey_agent.ranking_routes import create_ranking_router
from ocr_agent.routes import create_ocr_router
from ocr_agent.document_chat import document_chat_router

from app.orchestration.agents import AgentRegistry
from app.orchestration.assistant import AssistantReply, AssistantRequest, answer as answer_question
from app.orchestration.assistant_policies import find_policies
from app.orchestration.errors import CoordinationError
from app.orchestration.gateway import Principal, SpringGateway
from app.orchestration.first_stage import FirstStagePreparation, prepare_first_stage
from app.orchestration.interpreter import HybridInterpreter, JourneyRoute, OpenAIInterpreter, RuleInterpreter
from app.orchestration.models import Agent, Reply, SavedHomePolicies, SavedHomeSelection, Turn
from app.orchestration.service import Orchestrator
from app.orchestration.journey_memory import MemoryCommand, journey_memory
from app.orchestration.store import StateStore
from app.graph.workflow import graph
from app.graph.journey import JourneySupervisor, Step
from app.schemas.contracts import RunRequest, RunResponse


class JourneyRouteRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    workflow_id: UUID | None = None
    message: Annotated[str, StringConstraints(strict=True, strip_whitespace=True, min_length=1, max_length=500)]


class JourneyListingsRequest(ListingQuery):
    workflow_id: UUID | None = None


class PolicyRagRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    pan_id: Annotated[str, StringConstraints(strict=True, pattern=r"^[0-9]{1,40}$")]
    question: Annotated[str, StringConstraints(strict=True, strip_whitespace=True, min_length=1, max_length=500)]


class PolicyRagSource(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: Annotated[int, Field(strict=True, ge=1)]
    type: Literal["eligibility", "documents"]
    page: Annotated[int, Field(strict=True, ge=1)]
    quote: Annotated[str, StringConstraints(min_length=1, max_length=20000)]
    table: bool = Field(strict=True)


class PolicyRagClaim(BaseModel):
    model_config = ConfigDict(extra="forbid")
    source_id: Annotated[int, Field(strict=True, ge=1)]
    sentence: Annotated[str, StringConstraints(min_length=1, max_length=5000)]


class PolicyRagResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")
    status: Literal["ok", "empty", "needs_input"]
    pan_id: str
    file_name: str | None
    intent: Literal["eligibility", "documents", "both"]
    preview: Literal[False]
    sources: list[PolicyRagSource] = Field(max_length=32)
    claims: list[PolicyRagClaim] = Field(max_length=32)
    missing_fields: list[Literal["applicant_group"]] = Field(max_length=1)
    message: Annotated[str, StringConstraints(max_length=2000)]

    @model_validator(mode="after")
    def grounded_claims(self):
        ids = [source.id for source in self.sources]
        if len(ids) != len(set(ids)) or any(claim.source_id not in ids for claim in self.claims):
            raise ValueError("Invalid evidence references")
        if (self.status == "ok") != bool(self.claims):
            raise ValueError("Answer status does not match claims")
        if (self.status == "needs_input") != bool(self.missing_fields):
            raise ValueError("Missing input status mismatch")
        return self


def is_sqlite_locked(error: sqlite3.OperationalError) -> bool:
    code = getattr(error, "sqlite_errorcode", None)
    # 확장 오류 코드에서도 기본 오류 코드를 확인해 잠금만 구분한다.
    return isinstance(code, int) and (code & 0xFF) in (sqlite3.SQLITE_BUSY, sqlite3.SQLITE_LOCKED)


def create_app(orchestrator=None, *, service_token=None, testing=False, property_agents=None):
    # 테스트에서 전달한 총괄 객체와 운영 환경의 설정을 구분한다.
    rag_workers = ThreadPoolExecutor(max_workers=2, thread_name_prefix="policy-rag")
    rag_owners = set()
    journey = JourneySupervisor()

    @asynccontextmanager
    async def lifespan(application):
        try:
            yield
        finally:
            journey.close()
            rag_workers.shutdown(wait=False, cancel_futures=True)

    application = FastAPI(title="MOAON Maru Coordinator", version="1.0.0", lifespan=lifespan)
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
            limit = (72 if request.url.path == "/internal/ai/v1/journey/memory" else 16) * 1024
            if length > limit:
                return JSONResponse({"error_code": "REQUEST_TOO_LARGE"}, status_code=413)
            # 실제 본문도 확인해 잘못 선언된 크기로 제한을 넘지 못하게 한다.
            if len(await request.body()) > limit:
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

    application.include_router(create_ranking_router(principal, supervisor=journey))
    application.include_router(create_ocr_router(principal))

    @application.post("/internal/ai/v1/journey/listings")
    async def journey_listings(body: JourneyListingsRequest, who: Principal = Depends(principal)):
        query = ListingQuery.model_validate(body.model_dump(exclude={"workflow_id"}))
        return await journey.run(who.owner, body.workflow_id, Step("listings", lambda: direct_listings(query, who)))


    @application.post("/internal/ai/v1/journey/route", response_model=JourneyRoute)
    async def route_journey(body: JourneyRouteRequest, who: Principal = Depends(principal)):
        spring = os.environ.get("MARU_SPRING_ORIGIN")
        key = os.environ.get("OPENAI_API_KEY")
        if not spring or not key:
            raise CoordinationError("SERVICE_NOT_CONFIGURED", 503)
        try:
            gateway = SpringGateway(spring)
        except ValueError:
            raise CoordinationError("SERVICE_NOT_CONFIGURED", 503) from None
        await gateway.authorize(who)
        interpreter = OpenAIInterpreter(key, os.environ.get("MOAON_OPENAI_MODEL", "gpt-4.1-mini"))
        return await journey.run(who.owner, body.workflow_id, Step("route", lambda: interpreter.route_journey(body.message)))

    @application.post("/internal/ai/v1/assistant", response_model=AssistantReply)
    async def assistant(body: AssistantRequest, response: Response, who: Principal = Depends(principal)):
        # 마이페이지 질문에 답한다. 일정은 제안만 하고 저장은 사용자가 화면에서 확인한 뒤 한다.
        response.headers["Cache-Control"] = "no-store"
        spring = os.environ.get("MARU_SPRING_ORIGIN")
        key = os.environ.get("OPENAI_API_KEY")
        if not spring or not key:
            raise CoordinationError("SERVICE_NOT_CONFIGURED", 503)
        try:
            gateway = SpringGateway(spring, address_region=region_from_address)
        except ValueError:
            raise CoordinationError("SERVICE_NOT_CONFIGURED", 503) from None
        await gateway.authorize(who)
        interpreter = OpenAIInterpreter(key, os.environ.get("MOAON_OPENAI_MODEL", "gpt-4.1-mini"))
        return await answer_question(body, interpreter, lambda topic, excluded: find_policies(gateway, who, topic, excluded))

    @application.post("/internal/ai/v1/policies/questions", response_model=PolicyRagResponse)
    async def policy_question(body: PolicyRagRequest, response: Response, who: Principal = Depends(principal)):
        response.headers["Cache-Control"] = "no-store"
        spring = os.environ.get("MARU_SPRING_ORIGIN", "")
        password = os.environ.get("MARU_ELASTIC_PASSWORD", "")
        if not spring or not password.strip():
            raise CoordinationError("SERVICE_NOT_CONFIGURED", 503)
        try:
            gateway = SpringGateway(spring)
        except ValueError:
            raise CoordinationError("SERVICE_NOT_CONFIGURED", 503) from None
        await gateway.authorize(who)
        if who.owner in rag_owners:
            raise CoordinationError("USER_BUSY", 409, True)
        if len(rag_owners) >= 2:
            raise CoordinationError("SERVER_BUSY", 503, True)

        def run_rag():
            from policy_agent.rag_service import answer_policy_question
            return answer_policy_question(body.pan_id, body.question, es_password=password)

        rag_owners.add(who.owner)
        try:
            future = asyncio.get_running_loop().run_in_executor(rag_workers, run_rag)
        except Exception:
            rag_owners.discard(who.owner)
            raise
        # Keep the slot until the worker actually stops, even after HTTP cancellation.
        def finish(completed):
            rag_owners.discard(who.owner)
            if not completed.cancelled():
                completed.exception()

        future.add_done_callback(finish)
        try:
            result = await asyncio.wait_for(asyncio.shield(future), timeout=300)
            answer = PolicyRagResponse.model_validate(result)
            if answer.pan_id != body.pan_id:
                raise ValueError("Notice mismatch")
            return answer
        except (TimeoutError, httpx.TimeoutException):
            raise CoordinationError("AGENT_TIMEOUT", 504, True) from None
        except FileNotFoundError:
            raise CoordinationError("AGENT_UNAVAILABLE", 503) from None
        except httpx.HTTPStatusError as error:
            retryable = error.response.status_code in (429, 502, 503, 504)
            raise CoordinationError("UPSTREAM_UNAVAILABLE", 503, retryable) from None
        except httpx.RequestError:
            raise CoordinationError("UPSTREAM_UNAVAILABLE", 503, True) from None
        except (ValidationError, ValueError, KeyError, TypeError):
            raise CoordinationError("AGENT_SCHEMA_INVALID", 502) from None
        except (RuntimeError, OSError):
            raise CoordinationError("AGENT_FAILED", 502) from None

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
                if os.getenv("MARU_POLICY_ENABLED") == "1":
                    from policy_agent.matching import region_from_address
                    from policy_agent.service import policy_adapter
                    if Agent.POLICY not in agents.adapters:
                        from app.orchestration.policy_integration import register_policy_agent
                        adapter = policy_adapter(spring, mode=os.getenv("MARU_POLICY_MODE", "basic"),
                                                 es_password=os.getenv("MARU_ELASTIC_PASSWORD"))
                        agents = register_policy_agent(agents, adapter.call, version=adapter.version,
                                                       retry_safe=adapter.retry_safe)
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

    application.include_router(document_chat_router(principal, coordinator))

    @application.post("/internal/ai/v1/journey/memory")
    async def memory(body: MemoryCommand, who: Principal = Depends(principal), service=Depends(coordinator)):
        return await journey_memory(service, who, body)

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

    @application.post("/internal/ai/v1/policies/selected-home", response_model=SavedHomePolicies)
    async def selected_home_policies(body: SavedHomeSelection, response: Response, who: Principal = Depends(principal),
                                     service=Depends(coordinator)):
        response.headers["Cache-Control"] = "no-store"
        async def analyze():
            return await service.saved_home_policies(
                who, body.selected_id, body.user_request, body.policy_topic, body.excluded_topics,
                topic_required=body.topic_required,
            )

        return await journey.run(who.owner, body.workflow_id, Step("policy", analyze, body.selected_id))

    @application.get("/internal/ai/v1/first-stage-preparation", response_model=FirstStagePreparation)
    async def first_stage_preparation(response: Response, who: Principal = Depends(principal), service=Depends(coordinator)):
        # 항상 인증된 최신 온보딩 상태를 읽는다. 결과를 저장하거나 에이전트를 호출하지 않는다.
        response.headers["Cache-Control"] = "no-store"
        return prepare_first_stage(await service._context(who))

    @application.post("/internal/ai/v1/conversations/{conversation_id}/turns", response_model=Reply)
    async def turn(conversation_id: UUID, body: Turn, who: Principal = Depends(principal), service=Depends(coordinator)):
        if body.journey is not None:
            action = "offer_policy" if body.journey.selected_id else "offer_search"
            return await journey.run(who.owner, None, Step(action, lambda: service.turn(who, conversation_id, body)))
        return await service.turn(who, conversation_id, body)

    return application


def load_local_setting(path: Path, key: str) -> None:
    """서버 환경변수가 없을 때만 지정된 로컬 파일에서 필요한 설정 하나를 읽는다."""
    if key in os.environ:
        return
    try:
        lines = path.read_text(encoding="utf-8-sig").splitlines()
    except FileNotFoundError:
        return
    for line in lines:
        name, separator, value = line.partition("=")
        if separator and name.strip() == key:
            value = value.strip()
            if len(value) >= 2 and value[0] == value[-1] and value[0] in ("'", '"'):
                value = value[1:-1]
            if value:
                os.environ[key] = value
            return


maru_root = Path(__file__).resolve().parents[1]
for setting in ("OPENAI_API_KEY", "MARU_STATE_DB", "MARU_SPRING_ORIGIN", "MARU_POLICY_ENABLED", "MARU_POLICY_MODE"):
    load_local_setting(maru_root / ".env", setting)
# 로컬에서는 Spring과 같은 토큰 파일을 사용해 값을 바꿀 때도 두 서버가 일치한다.
load_local_setting(maru_root.parent / "backend" / ".env", "MARU_SERVICE_TOKEN")
app = create_app()
