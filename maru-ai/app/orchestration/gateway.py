# Spring에서 인증된 사용자 맥락을 조회해 총괄 입력으로 변환한다.
import asyncio
from dataclasses import dataclass, field
from decimal import Decimal
from datetime import date
from urllib.parse import urlsplit

import httpx

from .errors import CoordinationError
from .broad_regions import normalize_broad_region
from .models import BroadRegion, Conditions, Context, Document, Property


@dataclass(frozen=True)
class Principal:
    owner: str
    # 인증 토큰은 저장, 응답, 에이전트 전달, 로그 기록 대상에서 제외한다.
    user_authorization: str = field(repr=False)


# 허용된 Spring 서버 주소 형식만 외부 요청에 사용한다.
def origin(value: str) -> str:
    parsed = urlsplit(value)
    # 서비스 주소에 자격증명이나 경로·쿼리를 넣지 못하게 한다.
    if parsed.username or parsed.password or parsed.query or parsed.fragment or parsed.path not in ("", "/"):
        raise ValueError("Expected a service origin")
    # 네트워크 통신은 HTTPS를 요구하고 로컬 개발만 HTTP를 허용한다.
    if parsed.scheme != "https" and not (parsed.scheme == "http" and parsed.hostname in ("localhost", "127.0.0.1", "::1")):
        raise ValueError("HTTPS required except for local development")
    # 호스트가 없는 주소는 목적지를 확정할 수 없어 거부한다.
    if not parsed.hostname:
        raise ValueError("Missing host")
    return value.rstrip("/")


# Spring 측 금액 단위를 원 단위로 변환한다.
def won(value):
    # 금액 미입력은 0원으로 추측하지 않고 그대로 비워 둔다.
    if value is None:
        return None
    # 불리언은 파이썬에서 숫자로 취급될 수 있어 금액에서 별도로 거부한다.
    if isinstance(value, bool):
        raise ValueError("Invalid amount")
    result = Decimal(str(value)) * 10_000
    # 음수·무한대·소수 원 단위는 금액으로 사용할 수 없어 거부한다.
    if not result.is_finite() or result < 0 or result != result.to_integral_value():
        raise ValueError("Invalid amount")
    return int(result)


# Spring 응답을 총괄 AI가 사용하는 공통 대화 맥락으로 변환한다.
def map_snapshot(raw_conditions, journey, files, *, address_region=None) -> Context:
    raw = raw_conditions or {}
    journey = journey or {}
    # Spring 응답의 기본 구조가 다르면 사용자 맥락을 만들지 않는다.
    if not isinstance(raw, dict) or not isinstance(journey, dict) or not isinstance(files, list):
        raise ValueError("Invalid Spring snapshot")
    # 과거 문자열도 지원한다. 알 수 없는 값은 버려 기존 대화를 막지 않는다.
    def broad_region(value):
        normalized = normalize_broad_region(value)
        return BroadRegion(**normalized) if normalized else None

    work_region = broad_region(raw.get("workRegion"))
    targets = raw.get("targetRegions")
    rooms = raw.get("roomTypes")
    target_regions = []
    for item in targets if isinstance(targets, list) else []:
        candidate = broad_region(item)
        if candidate and candidate not in target_regions and len(target_regions) < 5:
            target_regions.append(candidate)
    room_types = [room for room in ("원룸", "1.5룸", "투룸") if isinstance(rooms, list) and room in rooms]
    area = journey.get("area") or {}
    # 지역 정보의 구조가 잘못되면 예상과 다른 매물 그룹을 읽지 않는다.
    if not isinstance(area, dict):
        raise ValueError("Invalid area")
    region = " ".join(str(area.get(key) or "") for key in ("city", "name")).strip()
    group = journey.get("regions", {}).get(region, {}) if region else {}
    consent = raw.get("optionalConsent") == "agreed"
    income = raw.get("income") or {}
    birth = raw.get("birthDate") or {}
    age = None
    # 생년월일의 연·월·일이 모두 있을 때만 나이를 계산한다.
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
    # 과도한 매물·파일 목록으로 인한 자원 소모를 제한한다.
    if len(homes) > 20 or len(files) > 50:
        raise ValueError("Snapshot too large")
    # The region group identifies the search area, not a verified property location.
    def contract_date(item):
        value = item.get("contractDate")
        try:
            return date.fromisoformat(value) if isinstance(value, str) else None
        except ValueError:
            return None

    def selected_lease(item):
        lease = item.get("lease")
        if not address_region or item["id"] != group.get("selectedId") or not isinstance(lease, str):
            return None
        return {"월세": "MONTHLY", "전세": "JEONSE"}.get(lease)

    properties = [Property(id=item["id"], title=item["title"],
                           region=address_region(item.get("address")) if address_region and item["id"] == group.get("selectedId") else None,
                           lease_type=selected_lease(item),
                           deposit_won=won(item.get("deposit")), monthly_rent_won=won(item.get("rent")),
                           maintenance_won=won(item.get("maintenance")), area_square_meters=item.get("area"),
                           source_kind=item.get("sourceKind") if item.get("sourceKind") in ("SAMPLE", "RENTAL_TRANSACTION") else None,
                           contract_date=contract_date(item)) for item in homes]
    documents = [Document.from_spring(item) for item in files]
    # 기존 화면 번호 4와 5는 관리 화면이며 별도의 여정 단계가 아니다.
    stage = {1: "explore", 2: "explore", 6: "policy", 3: "contract"}.get(journey.get("view"), "explore" if area else "before_journey")
    return Context(conditions=conditions, work_region=work_region, target_regions=target_regions,
                   room_types=room_types, income_consent=consent, stage=stage,
                   properties=properties, selected_property_id=group.get("selectedId"), documents=documents)


class SpringGateway:
    """Only existing, owner-scoped GET APIs. No arbitrary URL, path, redirect or write."""
    def __init__(self, base_url: str, transport=None, *, address_region=None):
        self.base_url = origin(base_url)
        self.transport = transport
        self.address_region = address_region

    # Spring 인증 결과와 요청의 사용자 ID가 일치하는지 확인한다.
    async def authorize(self, principal: Principal):
        # 사용자 인증 정보가 없으면 사용자 소유 데이터를 조회하지 않는다.
        if not principal.user_authorization.startswith("Bearer "):
            raise CoordinationError("USER_AUTH_REQUIRED", 401)
        try:
            async with httpx.AsyncClient(timeout=httpx.Timeout(5, connect=2), trust_env=False, follow_redirects=False, transport=self.transport) as client:
                async with client.stream("GET", self.base_url + "/api/users/me", headers={"Authorization": principal.user_authorization}) as response:
                    # Spring에서 거부한 사용자의 자료를 총괄이 대신 열람하지 않는다.
                    if response.status_code in (401, 403):
                        raise CoordinationError("USER_AUTH_REJECTED", 403)
                    # 정상 응답이 아니면 빈 사용자 정보로 간주하지 않고 연결 오류로 처리한다.
                    if response.status_code != 200:
                        raise CoordinationError("SPRING_UNAVAILABLE", 503, True)
                    raw = bytearray()
                    async for chunk in response.aiter_bytes():
                        raw.extend(chunk)
                        # 사용자 인증 응답 크기를 제한한다.
                        if len(raw) > 16 * 1024:
                            raise CoordinationError("CONTEXT_TOO_LARGE", 502)
            import json
            identity = json.loads(raw)
            # 토큰의 실제 사용자와 요청된 소유자가 같은지 확인해 계정을 격리한다.
            if not isinstance(identity, dict) or identity.get("userId") != principal.owner:
                raise CoordinationError("USER_CONTEXT_MISMATCH", 403)
            # /api/users/me의 토큰과 이메일은 보관하지 않는다.
        except CoordinationError:
            raise
        except (httpx.HTTPError, ValueError, TypeError):
            raise CoordinationError("USER_AUTH_UNAVAILABLE", 503, True) from None

    # 사용자 조건, 여정, 파일 정보를 가져와 현재 맥락을 구성한다.
    async def snapshot(self, principal: Principal) -> Context:
        await self.authorize(principal)
        # 사용자 인증 정보가 없으면 사용자 소유 데이터를 조회하지 않는다.
        if not principal.user_authorization.startswith("Bearer "):
            raise CoordinationError("USER_AUTH_REQUIRED", 401)
        async with httpx.AsyncClient(base_url=self.base_url, timeout=httpx.Timeout(5, connect=2), follow_redirects=False, trust_env=False, transport=self.transport) as client:
            async def read(path):
                async with client.stream("GET", path, headers={"Authorization": principal.user_authorization}) as response:
                    # Spring에서 거부한 사용자의 자료를 총괄이 대신 열람하지 않는다.
                    if response.status_code in (401, 403):
                        raise CoordinationError("USER_AUTH_REJECTED", 403)
                    # 정상 응답이 아니면 빈 사용자 정보로 간주하지 않고 연결 오류로 처리한다.
                    if response.status_code != 200:
                        raise CoordinationError("SPRING_UNAVAILABLE", 503, response.status_code in (429, 502, 503, 504))
                    raw = bytearray()
                    async for chunk in response.aiter_bytes():
                        raw.extend(chunk)
                        # 사용자 상태 응답을 제한해 과도한 메모리 사용을 막는다.
                        if len(raw) > 256 * 1024:
                            raise CoordinationError("CONTEXT_TOO_LARGE", 502)
                    import json
                    return json.loads(raw)
            try:
                # 세 조회는 서로의 결과에 의존하지 않는다.
                values = await asyncio.gather(read("/api/my/state/conditions"), read("/api/my/state/journey"), read("/api/my/contract-files"))
                return map_snapshot(*values, address_region=self.address_region)
            except CoordinationError:
                raise
            except httpx.TimeoutException:
                raise CoordinationError("SPRING_TIMEOUT", 504, True) from None
            except httpx.HTTPError:
                raise CoordinationError("SPRING_UNAVAILABLE", 503, True) from None
            except (ValueError, TypeError, KeyError, AttributeError):
                raise CoordinationError("SPRING_CONTEXT_INVALID", 502) from None

    async def saved_journey_items(self, principal):
        """현재 사용자의 DB에서 선택 매물과 북마크한 정책만 투영한다."""
        try:
            async with httpx.AsyncClient(base_url=self.base_url, timeout=5, trust_env=False,
                                         transport=self.transport) as client:
                response = await client.get("/api/my/state/journey-memory-records",
                                            headers={"Authorization": principal.user_authorization})
                response.raise_for_status()
                records = response.json()
            policies = {key: {"kind": "policy", "id": key, "title": title}
                        for key, title in records["policies"].items()}
            return records["homes"], policies, records.get("receipts") or {}
        except (httpx.HTTPError, KeyError, TypeError, AttributeError, ValueError):
            raise CoordinationError("SAVED_STATE_UNAVAILABLE", 503, True) from None
