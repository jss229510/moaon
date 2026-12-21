import asyncio
from dataclasses import dataclass, field
from decimal import Decimal
from datetime import date
from urllib.parse import urlsplit

import httpx

from .errors import CoordinationError
from .models import Conditions, Context, Document, Property


@dataclass(frozen=True)
class Principal:
    owner: str
    # Never persisted, serialized in a response, passed to agents, or logged.
    user_authorization: str = field(repr=False)


def origin(value: str) -> str:
    parsed = urlsplit(value)
    if parsed.username or parsed.password or parsed.query or parsed.fragment or parsed.path not in ("", "/"):
        raise ValueError("Expected a service origin")
    if parsed.scheme != "https" and not (parsed.scheme == "http" and parsed.hostname in ("localhost", "127.0.0.1", "::1")):
        raise ValueError("HTTPS required except for local development")
    if not parsed.hostname:
        raise ValueError("Missing host")
    return value.rstrip("/")


def won(value):
    if value is None:
        return None
    if isinstance(value, bool):
        raise ValueError("Invalid amount")
    result = Decimal(str(value)) * 10_000
    if not result.is_finite() or result < 0 or result != result.to_integral_value():
        raise ValueError("Invalid amount")
    return int(result)


def map_snapshot(raw_conditions, journey, files) -> Context:
    raw = raw_conditions or {}
    journey = journey or {}
    if not isinstance(raw, dict) or not isinstance(journey, dict) or not isinstance(files, list):
        raise ValueError("Invalid Spring snapshot")
    area = journey.get("area") or {}
    if not isinstance(area, dict):
        raise ValueError("Invalid area")
    region = " ".join(str(area.get(key) or "") for key in ("city", "name")).strip()
    group = journey.get("regions", {}).get(region, {}) if region else {}
    consent = raw.get("optionalConsent") == "agreed"
    income = raw.get("income") or {}
    birth = raw.get("birthDate") or {}
    age = None
    if all(birth.get(key) for key in ("y", "m", "d")):
        born = date(int(birth["y"]), int(birth["m"]), int(birth["d"]))
        today = date.today()
        age = today.year-born.year-((today.month, today.day) < (born.month, born.day))
    conditions = Conditions(
        region=region or None, deposit_won=won(raw.get("depositBudget")),
        monthly_rent_won=won(raw.get("rentBudget")),
        income_won=won(income.get("amount")) if consent else None,
        income_basis=income.get("basis") if consent else None, age_years=age,
        homeless=raw.get("homeless") if raw.get("homeless") in ("yes", "no") else None,
        lives_apart=raw.get("livesApart") if raw.get("livesApart") in ("yes", "no") else None,
        lease_type={"월세": "MONTHLY", "전세": "JEONSE"}.get(raw.get("dealType")),
        max_commute_minutes=raw.get("maxCommute"),
    )
    homes = group.get("homes") or []
    if len(homes) > 20 or len(files) > 50:
        raise ValueError("Snapshot too large")
    properties = [Property(id=item["id"], title=item["title"], region=region,
                           deposit_won=won(item.get("deposit")), monthly_rent_won=won(item.get("rent")),
                           maintenance_won=won(item.get("maintenance")), area_square_meters=item.get("area")) for item in homes]
    documents = []
    for item in files:
        progress = item.get("progress") or {}
        documents.append(Document(
            id=item["fileId"], content_type=item["contentType"], size=item["size"],
            checklist_stage=progress.get("stage"), item_id=progress.get("itemId"),
            detailed_analysis_allowed=(
                progress.get("detailedAnalysisAllowed") is True
                and progress.get("classificationStatus") == "COMPLETED"
                and progress.get("ocrStatus") == "COMPLETED"
                and progress.get("documentTypeCode") not in (None, "", "UNKNOWN")
            ),
        ))
    # Legacy views 4/5 are management screens, not additional journey stages.
    stage = {1: "explore", 2: "explore", 6: "policy", 3: "contract"}.get(journey.get("view"), "explore" if area else "before_journey")
    return Context(conditions=conditions, income_consent=consent, stage=stage,
                   properties=properties, selected_property_id=group.get("selectedId"), documents=documents)


class SpringGateway:
    """Only existing, owner-scoped GET APIs. No arbitrary URL, path, redirect or write."""
    def __init__(self, base_url: str, transport=None):
        self.base_url = origin(base_url)
        self.transport = transport

    async def authorize(self, principal: Principal):
        if not principal.user_authorization.startswith("Bearer "):
            raise CoordinationError("USER_AUTH_REQUIRED", 401)
        try:
            async with httpx.AsyncClient(timeout=httpx.Timeout(5, connect=2), trust_env=False, follow_redirects=False, transport=self.transport) as client:
                async with client.stream("GET", self.base_url + "/api/users/me", headers={"Authorization": principal.user_authorization}) as response:
                    if response.status_code in (401, 403):
                        raise CoordinationError("USER_AUTH_REJECTED", 403)
                    if response.status_code != 200:
                        raise CoordinationError("SPRING_UNAVAILABLE", 503, True)
                    raw = bytearray()
                    async for chunk in response.aiter_bytes():
                        raw.extend(chunk)
                        if len(raw) > 16 * 1024:
                            raise CoordinationError("CONTEXT_TOO_LARGE", 502)
            import json
            identity = json.loads(raw)
            if not isinstance(identity, dict) or identity.get("userId") != principal.owner:
                raise CoordinationError("USER_CONTEXT_MISMATCH", 403)
            # /api/users/me also returns a token/email; retain neither.
        except CoordinationError:
            raise
        except (httpx.HTTPError, ValueError, TypeError):
            raise CoordinationError("USER_AUTH_UNAVAILABLE", 503, True) from None

    async def snapshot(self, principal: Principal) -> Context:
        await self.authorize(principal)
        if not principal.user_authorization.startswith("Bearer "):
            raise CoordinationError("USER_AUTH_REQUIRED", 401)
        async with httpx.AsyncClient(base_url=self.base_url, timeout=httpx.Timeout(5, connect=2), follow_redirects=False, trust_env=False, transport=self.transport) as client:
            async def read(path):
                async with client.stream("GET", path, headers={"Authorization": principal.user_authorization}) as response:
                    if response.status_code in (401, 403):
                        raise CoordinationError("USER_AUTH_REJECTED", 403)
                    if response.status_code != 200:
                        raise CoordinationError("SPRING_UNAVAILABLE", 503, response.status_code in (429, 502, 503, 504))
                    raw = bytearray()
                    async for chunk in response.aiter_bytes():
                        raw.extend(chunk)
                        if len(raw) > 256 * 1024:
                            raise CoordinationError("CONTEXT_TOO_LARGE", 502)
                    import json
                    return json.loads(raw)
            try:
                # These three reads do not depend on each other's results.
                values = await asyncio.gather(read("/api/my/state/conditions"), read("/api/my/state/journey"), read("/api/my/contract-files"))
                return map_snapshot(*values)
            except CoordinationError:
                raise
            except httpx.TimeoutException:
                raise CoordinationError("SPRING_TIMEOUT", 504, True) from None
            except httpx.HTTPError:
                raise CoordinationError("SPRING_UNAVAILABLE", 503, True) from None
            except (ValueError, TypeError, KeyError, AttributeError):
                raise CoordinationError("SPRING_CONTEXT_INVALID", 502) from None
