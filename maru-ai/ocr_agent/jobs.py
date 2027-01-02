"""단일 마루 프로세스에서 서류 분석을 접수하고 결과를 잠시 보관한다."""
import asyncio
from contextvars import Context
from dataclasses import dataclass, field
from datetime import date
from typing import Literal
from uuid import UUID, uuid4

from pydantic import BaseModel, ConfigDict

from app.orchestration.errors import CoordinationError

from .converter import LeaseConversion, convert_document
from .property_input import PropertyConversion, NAMES
from .inference import InferenceError, LeaseInferenceClient
from .models import Document, DocumentResult
from .service import analyze_converted_document


class LeaseJobStatus(BaseModel):
    model_config = ConfigDict(frozen=True)
    job_id: UUID
    status: Literal["PROCESSING", "COMPLETED", "FAILED"]
    message: str
    result: DocumentResult | None = None


@dataclass(repr=False)
class _Job:
    owner: str
    document_id: str
    reply: LeaseJobStatus
    stage: str
    item_id: str
    pending: LeaseConversion | PropertyConversion | None
    scope: tuple[frozenset[str], frozenset[str]]
    request_ids: set[UUID] = field(default_factory=set)
    task: asyncio.Task | None = None
    expiry: asyncio.TimerHandle | None = None


class LeaseJobs:
    """앱의 이벤트 루프 하나에서 공유한다. owner와 document는 인증된 서버 조회값만 받는다."""

    def __init__(self, client: LeaseInferenceClient, *, timeout: float = 300, retention: float = 600):
        if not (0 < timeout <= 300 and 0 < retention <= 600):
            raise ValueError("INVALID_JOB_DURATION")
        self._client = client
        self._timeout = timeout
        self._retention = retention
        self._gpu = asyncio.Lock()
        self._jobs: dict[UUID, _Job] = {}
        self._closed = False

    def submit(self, *, owner: str, document: Document, upload: dict, as_of: date,
               request_id: UUID | None = None, user_request: str | None = None, excluded_topics=()) -> LeaseJobStatus:
        """접수 전에 확정 여부와 개인정보를 검사한다. 모델 응답은 기다리지 않는다."""
        if self._closed:
            raise CoordinationError("AGENT_UNAVAILABLE", 503)
        if not owner or not owner.strip():
            raise CoordinationError("USER_CONTEXT_REQUIRED", 401)
        converted = convert_document(upload, document=document, as_of=as_of)
        scope = (frozenset(), frozenset())
        if isinstance(converted, LeaseConversion):
            converted = converted.scoped(user_request, excluded_topics)
            scope = (converted.included, converted.excluded)
        if request_id is not None:
            for job in self._jobs.values():
                if job.owner == owner and request_id in job.request_ids:
                    if job.document_id != document.id or job.scope != scope:
                        raise CoordinationError("REQUEST_ID_REUSED", 409)
                    return self.get(job.reply.job_id, owner=owner, document=document)
        # 검사부터 등록까지 await 없이 처리해 중복 클릭으로 추론이 겹치지 않게 한다.
        active = [job for job in self._jobs.values() if job.pending is not None]
        for job in active:
            if job.owner == owner:
                if job.document_id == document.id and job.pending == converted:
                    if request_id is not None:
                        if len(job.request_ids) >= 16:
                            raise CoordinationError("USER_BUSY", 409, True)
                        job.request_ids.add(request_id)
                    return job.reply
                raise CoordinationError("USER_BUSY", 409, True)
        if len(active) >= 4 or len(self._jobs) >= 128:
            raise CoordinationError("SERVER_BUSY", 503, True)

        loop = asyncio.get_running_loop()
        name = NAMES[converted.document_type] if isinstance(converted, PropertyConversion) else "계약서 특약"
        reply = LeaseJobStatus(job_id=uuid4(), status="PROCESSING", message=f"{name} 분석 중입니다.")
        job = _Job(owner, document.id, reply, document.checklist_stage, document.item_id, converted, scope)
        if request_id is not None:
            job.request_ids.add(request_id)
        self._jobs[reply.job_id] = job
        # 요청별 인증 정보나 원본 업로드 객체를 작업에 전달하지 않는다.
        job.task = loop.create_task(self._run(job, converted, loop.time() + self._timeout), context=Context())
        return reply

    def get(self, job_id: UUID, *, owner: str, document: Document) -> LeaseJobStatus:
        """조회할 때도 호출자가 현재 소유권과 분석 권한을 확인한 서류를 전달한다."""
        job = self._jobs.get(job_id)
        if (job is None or job.owner != owner or job.document_id != document.id
                or not document.can_analyze() or document.checklist_stage != job.stage or document.item_id != job.item_id):
            raise CoordinationError("DOCUMENT_NOT_FOUND", 404)
        return job.reply.model_copy(deep=True)

    async def _run(self, job: _Job, converted: LeaseConversion | PropertyConversion, deadline: float):
        job_id = job.reply.job_id
        try:
            # 단일 GPU가 근거 묶음 사이에 다른 서류 요청을 받아 503을 내지 않도록 직렬화한다.
            async with asyncio.timeout_at(deadline), self._gpu:
                result = await analyze_converted_document(converted, client=self._client)
            job.reply = LeaseJobStatus(job_id=job_id, status="COMPLETED", message=result.summary, result=result)
        except Exception as error:
            # 원격 오류 본문, 입력값, 예외 객체는 결과에 남기지 않는다.
            timed_out = isinstance(error, TimeoutError) or (
                isinstance(error, InferenceError) and str(error) == "MODEL_TIMEOUT"
            )
            message = "서류 분석 시간이 초과됐어요." if timed_out else "서류를 분석하지 못했어요."
            job.reply = LeaseJobStatus(job_id=job_id, status="FAILED", message=message + " 잠시 후 다시 시도해 주세요.")
        finally:
            job.task = None
            job.pending = None
            if not self._closed:
                job.expiry = asyncio.get_running_loop().call_later(self._retention, self._jobs.pop, job_id, None)

    async def aclose(self):
        """마루 종료 시 대기 중인 작업과 결과 만료 타이머를 정리한다."""
        self._closed = True
        tasks = []
        for job in self._jobs.values():
            if job.expiry is not None:
                job.expiry.cancel()
            if job.task is not None:
                tasks.append(job.task)
                job.task.cancel()
        self._jobs.clear()
        await asyncio.gather(*tasks, return_exceptions=True)
