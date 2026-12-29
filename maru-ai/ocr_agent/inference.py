"""마루에서 SSH 로컬 포워딩을 통해 계약서 모델을 호출한다."""
import asyncio
import os
import re

import httpx

from .converter import LeaseConversion
from .risk_analyzer import LEASE_PATH, MAX_RESPONSE, Finding, LeaseRequest, authorization, parse_finding


class InferenceError(RuntimeError):
    """원문, 토큰, 원격 오류 본문을 포함하지 않는 호출 오류."""


class LeaseInferenceClient:
    def __init__(self, origin: str, token: str, *, transport: httpx.AsyncBaseTransport | None = None):
        # 학원 제공 Ollama와 분리된 SSH 로컬 터널만 지원한다.
        if not re.fullmatch(r"http://127\.0\.0\.1:[1-9][0-9]{0,4}", origin) or int(origin.rsplit(":", 1)[1]) > 65535:
            raise ValueError("INVALID_LEASE_API_ORIGIN")
        self._url = origin + LEASE_PATH
        self._auth = authorization(token)
        self._transport = transport

    @classmethod
    def from_env(cls):
        return cls(os.environ.get("MOAON_LEASE_API_ORIGIN", ""), os.environ.get("MOAON_LEASE_API_TOKEN", ""))

    async def analyze(self, converted: LeaseConversion) -> list[Finding]:
        if not converted.groups:
            return []
        if len(converted.groups) > 20:
            raise InferenceError("TOO_MANY_CLAUSE_GROUPS")
        try:
            requests = [LeaseRequest.model_validate(item) for item in converted.model_inputs()]
        except ValueError:
            raise InferenceError("INVALID_LEASE") from None
        try:
            async with asyncio.timeout(300), httpx.AsyncClient(
                transport=self._transport, follow_redirects=False, trust_env=False,
                timeout=httpx.Timeout(90, connect=5, write=10, pool=5),
                headers={"Authorization": self._auth, "Accept-Encoding": "identity"},
            ) as client:
                # 순서가 같은 결과만 반환한다. 중간에 실패하면 일부 결과로 전체 문서를 판정하지 않는다.
                return [await self._one(client, item) for item in requests]
        except (TimeoutError, httpx.TimeoutException):
            raise InferenceError("MODEL_TIMEOUT") from None
        except httpx.HTTPError:
            raise InferenceError("MODEL_UNAVAILABLE") from None

    async def _one(self, client: httpx.AsyncClient, item: LeaseRequest) -> Finding:
        async with client.stream("POST", self._url, json=item.model_dump(exclude_unset=True)) as response:
            if response.status_code != 200:
                code = {
                    401: "MODEL_AUTH_FAILED", 403: "MODEL_AUTH_FAILED", 413: "INPUT_TOO_LARGE",
                    422: "INVALID_LEASE", 502: "INVALID_MODEL_OUTPUT", 503: "MODEL_UNAVAILABLE",
                }.get(response.status_code, "MODEL_REQUEST_FAILED")
                raise InferenceError(code)
            mime = response.headers.get("content-type", "").partition(";")[0].strip().lower()
            if mime != "application/json" or response.headers.get("content-encoding", "identity") != "identity":
                raise InferenceError("INVALID_MODEL_OUTPUT")
            body = bytearray()
            async for chunk in response.aiter_bytes():
                if len(body) + len(chunk) > MAX_RESPONSE:
                    raise InferenceError("INVALID_MODEL_OUTPUT")
                body.extend(chunk)
            try:
                return parse_finding(bytes(body), item)
            except ValueError:
                raise InferenceError("INVALID_MODEL_OUTPUT") from None
