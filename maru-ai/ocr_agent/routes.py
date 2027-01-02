"""Spring이 인증한 본인의 확정 서류 한 건을 접수하거나 결과를 조회한다."""
import json
import os
from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone
from typing import Annotated
from uuid import UUID

import httpx
from fastapi import APIRouter, Depends, Path, Response
from pydantic import BaseModel, ConfigDict, Field

from app.orchestration.errors import CoordinationError
from app.orchestration.gateway import Principal, origin

from .converter import LeaseConversionError
from .inference import LeaseInferenceClient
from .jobs import LeaseJobs, LeaseJobStatus
from .models import Document

FileId = Annotated[str, Path(pattern=r"^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\.pdf$")]
KST = timezone(timedelta(hours=9))


class ReviewRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    userRequest: str | None = Field(default=None, max_length=500)
    excludedTopics: list[Annotated[str, Field(min_length=1, max_length=40)]] | None = Field(default=None, max_length=12)


class RiskReply(LeaseJobStatus):
    document_id: str
    request_id: UUID | None = None


async def _owned(who: Principal, file_id: str, *, evidence: bool, transport=None):
    if not who.user_authorization.startswith("Bearer "):
        raise CoordinationError("USER_AUTH_REQUIRED", 401)
    try:
        base = origin(os.environ.get("MARU_SPRING_ORIGIN", ""))
    except ValueError:
        raise CoordinationError("SERVICE_NOT_CONFIGURED", 503) from None
    try:
        async with httpx.AsyncClient(base_url=base, timeout=5, follow_redirects=False, trust_env=False,
                                     transport=transport) as client:
            async with client.stream("GET", f"/api/my/contract-files/{file_id}/risk-input",
                                     params={"evidence": evidence},
                                     headers={"Authorization": who.user_authorization}) as r:
                if r.status_code in (401, 403):
                    raise CoordinationError("USER_AUTH_REJECTED", 403)
                if r.status_code in (404, 409):
                    raise CoordinationError("DOCUMENT_NOT_FOUND", r.status_code)
                if r.status_code != 200:
                    raise CoordinationError("SPRING_UNAVAILABLE", 503, True)
                raw = bytearray()
                async for chunk in r.aiter_bytes():
                    if len(raw) + len(chunk) > 256 * 1024:
                        raise CoordinationError("CONTEXT_TOO_LARGE", 502)
                    raw.extend(chunk)
        body = json.loads(raw)
        if body["owner"] != who.owner:
            raise CoordinationError("USER_CONTEXT_MISMATCH", 403)
        upload = body["upload"]
        document = Document.from_spring(upload)
        if (document.id != file_id or not document.can_analyze()
                or upload["verification"]["confirmed"] is not True):
            raise CoordinationError("DOCUMENT_NOT_FOUND", 404)
        return document, upload
    except httpx.TimeoutException:
        raise CoordinationError("SPRING_TIMEOUT", 504, True) from None
    except httpx.HTTPError:
        raise CoordinationError("SPRING_UNAVAILABLE", 503, True) from None
    except (ValueError, TypeError, KeyError, AttributeError):
        raise CoordinationError("SPRING_CONTEXT_INVALID", 502) from None


def create_ocr_router(principal, *, client=None, transport=None):
    jobs = LeaseJobs(client or LeaseInferenceClient.from_env())

    @asynccontextmanager
    async def lifespan(_app):
        try:
            yield
        finally:
            await jobs.aclose()

    router = APIRouter(prefix="/internal/ai/v1/ocr", lifespan=lifespan)

    @router.post("/{file_id}/risk-jobs/{request_id}", status_code=202)
    async def submit(file_id: FileId, request_id: UUID, response: Response,
                     scope: ReviewRequest | None = None, who: Principal = Depends(principal)) -> RiskReply:
        document, upload = await _owned(who, file_id, evidence=True, transport=transport)
        try:
            reply = jobs.submit(owner=who.owner, document=document, upload=upload, request_id=request_id,
                                as_of=datetime.now(KST).date(), user_request=scope.userRequest if scope else None,
                                excluded_topics=(scope.excludedTopics or []) if scope else ())
        except LeaseConversionError:
            raise CoordinationError("INVALID_REQUEST", 422) from None
        response.headers["Cache-Control"] = "no-store"
        return RiskReply(**reply.model_dump(), document_id=file_id, request_id=request_id)

    @router.get("/{file_id}/risk-jobs/{job_id}")
    async def status(file_id: FileId, job_id: UUID, response: Response,
                     who: Principal = Depends(principal)) -> RiskReply:
        document, _ = await _owned(who, file_id, evidence=False, transport=transport)
        reply = jobs.get(job_id, owner=who.owner, document=document)
        response.headers["Cache-Control"] = "no-store"
        return RiskReply(**reply.model_dump(), document_id=file_id)

    return router
