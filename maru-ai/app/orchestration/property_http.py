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
    if "%" in host:
        return False
    try:
        ipaddress.ip_address(host)
        return True
    except ValueError:
        pass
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
        if not isinstance(base_url, str) or any(char.isspace() or ord(char) < 32 or ord(char) == 127 for char in base_url):
            raise ValueError("Invalid property service origin")
        self.base_url = origin(base_url)
        try:
            parsed = urlsplit(self.base_url)
            if (not parsed.hostname or not _valid_host(parsed.hostname)
                    or parsed.netloc.endswith(":") or parsed.port == 0):
                raise ValueError("Invalid host or port")
            httpx.URL(self.base_url)
        except (ValueError, httpx.InvalidURL):
            raise ValueError("Invalid property service origin") from None
        if (not isinstance(service_token, str) or len(service_token) < 32
                or any(not 33 <= ord(char) <= 126 for char in service_token)):
            raise ValueError("A valid property service token is required")
        self._service_token = service_token
        self._transport = transport

    async def __call__(self, call: AgentCall) -> dict:
        allowed = {"region", "deposit_won", "monthly_rent_won", "lease_type", "room_type"}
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
                    if response.status_code in (429, 502, 503, 504):
                        raise CoordinationError("AGENT_UNAVAILABLE", 503, True)
                    if response.status_code != 200:
                        raise CoordinationError("AGENT_FAILED", 502)
                    raw = bytearray()
                    async for chunk in response.aiter_bytes():
                        raw.extend(chunk)
                        if len(raw) > 64 * 1024:
                            raise CoordinationError("AGENT_RESPONSE_TOO_LARGE", 502)
            result = json.loads(raw)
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
