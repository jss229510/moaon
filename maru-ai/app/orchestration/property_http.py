# 1단계 매물 에이전트용 HTTP 호출 경계이며 자동으로 활성화되지 않는다.
"""Proposed HTTP transport for the first-stage property agent.

The receiving service must implement this contract before activation.  This
client is not registered automatically and never forwards user credentials.
"""
import ipaddress
import json
import re
from urllib.parse import urlsplit

import httpx

from .errors import CoordinationError
from .gateway import origin
from .models import Agent, AgentCall, Intent


def _valid_host(host: str) -> bool:
    # 호스트에 영역 식별자나 퍼센트 인코딩이 섞인 주소를 거부한다.
    if "%" in host:
        return False
    try:
        ipaddress.ip_address(host)
        return True
    except ValueError:
        pass
    # 유효한 IP로 파싱되지 않는 숫자형 호스트를 일반 도메인으로 처리하지 않는다.
    if re.fullmatch(r"[0-9.]+", host):
        return False
    try:
        name = host.encode("idna").decode("ascii").removesuffix(".")
    except UnicodeError:
        return False
    return bool(name) and len(name) <= 253 and all(
        len(part) <= 63 and re.fullmatch(r"[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?", part)
        for part in name.split(".")
    )


class PropertyHttpClient:
    def __init__(self, base_url: str, service_token: str, *, transport=None):
        # 공백이나 제어 문자가 섞인 서비스 주소는 호출 전에 거부한다.
        if not isinstance(base_url, str) or any(char.isspace() or ord(char) < 32 or ord(char) == 127 for char in base_url):
            raise ValueError("Invalid property service origin")
        self.base_url = origin(base_url)
        try:
            parsed = urlsplit(self.base_url)
            # 호스트와 포트가 유효하지 않으면 HTTP 클라이언트를 만들지 않는다.
            if (not parsed.hostname or not _valid_host(parsed.hostname)
                    or parsed.netloc.endswith(":") or parsed.port == 0):
                raise ValueError("Invalid host or port")
            httpx.URL(self.base_url)
        except (ValueError, httpx.InvalidURL):
            raise ValueError("Invalid property service origin") from None
        # 서비스 토큰의 최소 길이와 출력 가능한 문자 범위를 확인한다.
        if (not isinstance(service_token, str) or len(service_token) < 32
                or any(not 33 <= ord(char) <= 126 for char in service_token)):
            raise ValueError("A valid property service token is required")
        self._service_token = service_token
        self._transport = transport

    async def __call__(self, call: AgentCall) -> dict:
        allowed = {"region", "deposit_won", "monthly_rent_won", "lease_type", "room_type"}
        # 매물 검색과 무관한 문서·개인 조건이 외부 호출에 섞이지 않도록 차단한다.
        if (call.agent != Agent.PROPERTY or call.intent != Intent.PROPERTY_SEARCH
                or call.property is not None or call.properties or call.document is not None
                or call.ocr_artifact_id is not None
                or any(value is not None for key, value in call.conditions.model_dump().items() if key not in allowed)):
            raise CoordinationError("AGENT_SCHEMA_INVALID", 502)
        try:
            async with httpx.AsyncClient(
                timeout=httpx.Timeout(7, connect=2), transport=self._transport,
                trust_env=False, follow_redirects=False,
            ) as client:
                async with client.stream(
                    "POST", self.base_url + "/internal/agents/property-search",
                    headers={"Authorization": "Bearer " + self._service_token},
                    json=call.model_dump(mode="json"),
                ) as response:
                    # 일시적으로 회복될 수 있는 서버 오류는 재시도 가능한 오류로 분류한다.
                    if response.status_code in (429, 502, 503, 504):
                        raise CoordinationError("AGENT_UNAVAILABLE", 503, True)
                    # 그 밖의 실패 응답은 성공 결과로 읽지 않는다.
                    if response.status_code != 200:
                        raise CoordinationError("AGENT_FAILED", 502)
                    raw = bytearray()
                    async for chunk in response.aiter_bytes():
                        raw.extend(chunk)
                        # 응답을 스트리밍하면서 크기를 제한해 메모리 사용을 방어한다.
                        if len(raw) > 64 * 1024:
                            raise CoordinationError("AGENT_RESPONSE_TOO_LARGE", 502)
            result = json.loads(raw)
            # 응답 객체와 실제·테스트 출처 표시가 명시되었는지 확인한다.
            if not isinstance(result, dict) or result.get("source_kind") not in ("real", "mock"):
                raise ValueError("Expected an object")
            return result
        except CoordinationError:
            raise
        except httpx.TimeoutException:
            raise CoordinationError("AGENT_TIMEOUT", 504, True) from None
        except httpx.NetworkError:
            raise CoordinationError("AGENT_UNAVAILABLE", 503, True) from None
        except httpx.HTTPError:
            raise CoordinationError("AGENT_FAILED", 502) from None
        except (ValueError, TypeError):
            raise CoordinationError("AGENT_SCHEMA_INVALID", 502) from None
