"""총괄의 서류 조회 전용 경로. 대화 저장소, 추론, 공용 snapshot을 사용하지 않는다."""
import json
from typing import Annotated, Literal

import httpx
from fastapi import APIRouter, Depends, Query, Response
from pydantic import BaseModel, Field, StrictBool

from app.orchestration.errors import CoordinationError
from app.orchestration.gateway import Principal
from .routes import FileId

State = Literal["VERIFIED", "MANUAL", "NEEDS_REVIEW", "EMPTY"]
Source = Literal["default", "risk", "partial", "summary"]
Topic = Annotated[str, Field(min_length=1, max_length=40)]


class Checklist(BaseModel):
    items: dict[str, State]
    taxParts: dict[Literal["nationalTax", "localTax"], State] = Field(min_length=2)


class Progress(BaseModel):
    documentTypeCode: str
    itemId: str | None = None
    stage: str | None = None
    ocrStatus: str
    classificationStatus: str
    detailedAnalysisAllowed: StrictBool
    analysisStatus: str | None = None


class Availability(BaseModel):
    full: StrictBool
    partial: StrictBool
    summary: StrictBool
    status: str


class File(BaseModel):
    fileId: str
    originalName: str
    createdAt: str | None = None
    progress: Progress
    risk: Availability | None = None


def _project(data, resource, source):
    if resource == "files":
        if not isinstance(data, list) or len(data) > 50:
            raise ValueError()
        return [File.model_validate(item).model_dump() for item in data]
    if resource == "checklist":
        return Checklist.model_validate(data).model_dump()
    if not isinstance(data, dict) or not isinstance(data.get("warnings"), list):
        raise ValueError()
    own = data.get("source") == "OCR_AGENT"
    if own:
        code = data.get("documentTypeCode")
        if (code not in {"LEASE_CONTRACT", "REAL_ESTATE_REGISTER", "BUILDING_REGISTER"}
                or data.get("partial") is not (source == "partial") or source == "summary"
                or not all(isinstance(data.get(k), list) for k in ("findings", "checks"))):
            raise ValueError()
    elif source in {"partial", "risk"}:
        raise ValueError()
    # 분석 결과만 전달하고 OCR 필드 전체나 내부 상태는 내보내지 않는다.
    keys = ("source", "documentTypeCode", "documentType", "partial", "summary", "warnings",
            "checks", "findings", "observations", "deposit", "monthlyRent", "maintenanceFee",
            "monthlyTotal", "period", "leaseType", "revision", "revisionEvidence", "excludedFields")
    return {k: data[k] for k in keys if k in data}


async def read_documents(gateway, who, resource, *, file_id=None, source="default", exclude=()):
    await gateway.authorize(who)
    path = "/api/my/contract-files"
    params = []
    if resource == "checklist":
        path += "/checklist-status"
    elif resource == "analysis":
        path += f"/{file_id}/analysis"
        params = [("source", source), *(("exclude", term) for term in exclude)]
    try:
        async with httpx.AsyncClient(base_url=gateway.base_url, timeout=httpx.Timeout(4, connect=2),
                                     transport=gateway.transport, trust_env=False, follow_redirects=False) as client:
            async with client.stream("GET", path, params=params,
                                     headers={"Authorization": who.user_authorization}) as response:
                if response.status_code in (401, 403):
                    raise CoordinationError("USER_AUTH_REJECTED", 403)
                if response.status_code in (400, 404, 409):
                    raise CoordinationError("DOCUMENT_NOT_FOUND", response.status_code)
                if response.status_code != 200:
                    raise CoordinationError("SPRING_UNAVAILABLE", 503, True)
                raw = bytearray()
                async for chunk in response.aiter_bytes():
                    if len(raw) + len(chunk) > 256 * 1024:
                        raise CoordinationError("CONTEXT_TOO_LARGE", 502)
                    raw.extend(chunk)
        return _project(json.loads(raw), resource, source)
    except httpx.TimeoutException:
        raise CoordinationError("SPRING_TIMEOUT", 504, True) from None
    except httpx.HTTPError:
        raise CoordinationError("SPRING_UNAVAILABLE", 503, True) from None
    except (ValueError, TypeError):
        raise CoordinationError("SPRING_CONTEXT_INVALID", 502) from None


def document_chat_router(principal, coordinator):
    router = APIRouter(prefix="/internal/ai/v1/contract-files")

    @router.get("")
    async def files(response: Response, who: Principal = Depends(principal), service=Depends(coordinator)):
        response.headers["Cache-Control"] = "no-store"
        return await read_documents(service.gateway, who, "files")

    @router.get("/checklist-status")
    async def checklist(response: Response, who: Principal = Depends(principal), service=Depends(coordinator)):
        response.headers["Cache-Control"] = "no-store"
        return await read_documents(service.gateway, who, "checklist")

    @router.get("/{file_id}/analysis")
    async def analysis(response: Response, file_id: FileId, source: Source = "default",
                       exclude: Annotated[list[Topic] | None, Query(max_length=12)] = None,
                       who: Principal = Depends(principal), service=Depends(coordinator)):
        response.headers["Cache-Control"] = "no-store"
        return await read_documents(service.gateway, who, "analysis", file_id=file_id,
                                    source=source, exclude=exclude or ())

    return router
