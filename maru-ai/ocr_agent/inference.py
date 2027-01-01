"""마루에서 요청 단위 SSH 연결로 계약서 모델을 호출한다."""
import asyncio
import os
import re
from contextlib import suppress
from pathlib import Path

import httpx

from .converter import LeaseConversion
from .property_input import PropertyConversion
from .risk_analyzer import REQUEST, LEASE_PATH, MAX_RESPONSE, Finding, DocumentRequest, authorization, parse_finding


class InferenceError(RuntimeError):
    """원문, 토큰, 원격 오류 본문을 포함하지 않는 호출 오류."""


def _check_status(status: int):
    if status != 200:
        code = {
            401: "MODEL_AUTH_FAILED", 403: "MODEL_AUTH_FAILED", 413: "INPUT_TOO_LARGE",
            422: "INVALID_LEASE", 502: "INVALID_MODEL_OUTPUT", 503: "MODEL_UNAVAILABLE",
        }.get(status, "MODEL_REQUEST_FAILED")
        raise InferenceError(code)


def _parse(data: bytes, item: DocumentRequest) -> Finding:
    try:
        return parse_finding(data, item)
    except ValueError:
        raise InferenceError("INVALID_MODEL_OUTPUT") from None


class LeaseInferenceClient:
    def __init__(self, origin: str, token: str, *, transport: httpx.AsyncBaseTransport | None = None):
        # 테스트용으로 주입한 전송 계층에서만 기존 HTTP 요청/응답 계약을 검사한다.
        if transport is None:
            raise ValueError("EXPLICIT_TRANSPORT_REQUIRED")
        if not re.fullmatch(r"http://127\.0\.0\.1:[1-9][0-9]{0,4}", origin) or int(origin.rsplit(":", 1)[1]) > 65535:
            raise ValueError("INVALID_LEASE_API_ORIGIN")
        self._url = origin + LEASE_PATH
        self._auth = authorization(token)
        self._transport = transport

    @classmethod
    def from_env(cls):
        return _OnDemandClient()

    async def analyze(self, converted: LeaseConversion | PropertyConversion) -> list[Finding]:
        if not converted.groups:
            return []
        if len(converted.groups) > 20:
            raise InferenceError("TOO_MANY_CLAUSE_GROUPS")
        try:
            requests = [REQUEST.validate_python(item) for item in converted.model_inputs()]
        except ValueError:
            raise InferenceError("INVALID_LEASE") from None
        try:
            async with asyncio.timeout(300):
                return await self._send(requests)
        except (TimeoutError, httpx.TimeoutException):
            raise InferenceError("MODEL_TIMEOUT") from None
        except (httpx.HTTPError, OSError):
            raise InferenceError("MODEL_UNAVAILABLE") from None

    async def _send(self, requests: list[DocumentRequest]) -> list[Finding]:
        async with httpx.AsyncClient(
            transport=self._transport, follow_redirects=False, trust_env=False,
            timeout=httpx.Timeout(90, connect=5, write=10, pool=5),
            headers={"Authorization": self._auth, "Accept-Encoding": "identity"},
        ) as client:
            return [await self._one(client, item) for item in requests]

    async def _one(self, client: httpx.AsyncClient, item: DocumentRequest) -> Finding:
        async with client.stream("POST", self._url, json=item.model_dump(exclude_unset=True)) as response:
            _check_status(response.status_code)
            mime = response.headers.get("content-type", "").partition(";")[0].strip().lower()
            if mime != "application/json" or response.headers.get("content-encoding", "identity") != "identity":
                raise InferenceError("INVALID_MODEL_OUTPUT")
            body = bytearray()
            async for chunk in response.aiter_bytes():
                if len(body) + len(chunk) > MAX_RESPONSE:
                    raise InferenceError("INVALID_MODEL_OUTPUT")
                body.extend(chunk)
            return _parse(bytes(body), item)


class _OnDemandClient(LeaseInferenceClient):
    """한 서류의 근거 묶음을 단일 SSH 세션으로 전달한다. 제출한 요청은 재전송하지 않는다."""

    def __init__(self):
        self._ssh = str(Path(os.environ["WINDIR"]) / "System32/OpenSSH/ssh.exe") if os.name == "nt" else "ssh"

    async def _send(self, requests: list[DocumentRequest]) -> list[Finding]:
        bodies = [item.model_dump_json(exclude_unset=True).encode() for item in requests]
        if any(len(body) > 32768 for body in bodies):
            raise InferenceError("INPUT_TOO_LARGE")
        proc = await asyncio.create_subprocess_exec(
            self._ssh, "-T", "-o", "BatchMode=yes", "-o", "StrictHostKeyChecking=yes",
            "-o", "UpdateHostKeys=no", "-o", "ConnectTimeout=10", "-o", "ClearAllForwardings=yes",
            "-o", "ForwardAgent=no", "-o", "ServerAliveInterval=20", "-o", "ServerAliveCountMax=3",
            "H200_Server", "python3 -B ~/moaon-h200-*/moaon-h200-v1/lease_api_v2/ocr_agent/lease_control.py Auto",
            stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.DEVNULL,
            limit=MAX_RESPONSE + 8,
        )
        try:
            if await asyncio.wait_for(proc.stdout.readline(), 260) != b"READY\n":
                raise InferenceError("MODEL_UNAVAILABLE")
            results = []
            for item, body in zip(requests, bodies, strict=True):
                proc.stdin.write(body + b"\n")
                await proc.stdin.drain()
                line = await asyncio.wait_for(proc.stdout.readline(), 90)
                if not line:
                    raise InferenceError("MODEL_UNAVAILABLE")
                if not re.match(rb"^[0-9]{3} ", line) or not line.endswith(b"\n"):
                    raise InferenceError("INVALID_MODEL_OUTPUT")
                _check_status(int(line[:3]))
                results.append(_parse(line[4:-1], item))
            return results
        except ValueError:
            raise InferenceError("INVALID_MODEL_OUTPUT") from None
        finally:
            proc.stdin.close()
            try:
                await asyncio.wait_for(proc.wait(), 2)
            except (TimeoutError, asyncio.CancelledError) as error:
                with suppress(ProcessLookupError):
                    proc.kill()  # 이 요청이 생성한 로컬 SSH 클라이언트만 정리한다.
                await proc.wait()
                if isinstance(error, asyncio.CancelledError):
                    raise
