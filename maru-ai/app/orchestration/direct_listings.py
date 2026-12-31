"""총괄의 실거래 검색 진입점. 인증된 회원의 주거 조건만 담당 에이전트에 전달한다."""
import json
import os

import httpx

from app.orchestration.errors import CoordinationError
from app.orchestration.gateway import SpringGateway, won
from journey_agent.direct_listings import find_listings


async def direct_listings(query, principal):
    spring = os.environ.get("MARU_SPRING_ORIGIN")
    if not spring:
        raise CoordinationError("SERVICE_NOT_CONFIGURED", 503)
    gateway = SpringGateway(spring)
    await gateway.authorize(principal)
    async with httpx.AsyncClient(base_url=gateway.base_url, headers={"Authorization": principal.user_authorization},
                                 timeout=httpx.Timeout(85, connect=3), trust_env=False) as client:
        async def read(method, url, **options):
            async with client.stream(method, url, **options) as reply:
                if reply.status_code != 200:
                    raise CoordinationError("SPRING_UNAVAILABLE", reply.status_code if reply.status_code in (400, 401, 403, 429) else 503)
                data = bytearray()
                async for chunk in reply.aiter_bytes():
                    data.extend(chunk)
                    if len(data) > 256 * 1024:
                        raise CoordinationError("CONTEXT_TOO_LARGE", 502)
                return json.loads(data)

        async def search(area, housing):
            return await read("POST", "/api/my/rental-examples/search", params={"area": area}, json={"housing": housing})

        try:
            raw = await read("GET", "/api/my/state/conditions") or {}
            target = next(iter(raw.get("targetRegions") or []), {}) or {}
            rooms = raw.get("roomTypes") or []
            profile = {"region": " ".join(filter(None, [target.get("sido"), target.get("sigungu")])),
                       "lease": {"월세": "MONTHLY", "전세": "JEONSE"}.get(raw.get("dealType")),
                       "rent": won(raw.get("rentBudget")), "deposit": won(raw.get("depositBudget")),
                       "room": {"원룸": "ONE_ROOM", "1.5룸": "ONE_AND_HALF_ROOM", "투룸": "TWO_ROOM"}.get(rooms[0]) if len(rooms) == 1 else None}
            return await find_listings(query, profile, search)
        except httpx.TimeoutException:
            raise CoordinationError("SPRING_TIMEOUT", 504) from None
        except httpx.HTTPError:
            raise CoordinationError("SPRING_UNAVAILABLE", 503) from None
        except (TypeError, AttributeError, ValueError):
            raise CoordinationError("SPRING_CONTEXT_INVALID", 502) from None
