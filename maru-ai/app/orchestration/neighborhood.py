# Spring 통근 추천 API를 호출하고 표시 가능한 지역 후보로 검증한다.
import json

import httpx

from .errors import CoordinationError
from .gateway import origin
from .models import CommuteCandidate, CommuteRecommendation, CommuteRecommendationRequest


class SpringCommuteClient:
    def __init__(self, base_url: str, transport: httpx.AsyncBaseTransport | None = None):
        self.base_url = origin(base_url)
        self.transport = transport

    async def recommend(self, request: CommuteRecommendationRequest) -> CommuteRecommendation:
        try:
            async with httpx.AsyncClient(
                timeout=httpx.Timeout(20, connect=3), transport=self.transport,
                trust_env=False, follow_redirects=False,
            ) as client:
                async with client.stream(
                    "POST", self.base_url + "/api/recommendations/neighborhoods",
                    json=request.model_dump(mode="json", exclude_none=True),
                ) as response:
                    # Spring 통근 추천 실패를 빈 후보 목록으로 오인하지 않는다.
                    if response.status_code != 200:
                        raise CoordinationError(
                            "SPRING_UNAVAILABLE", 503, response.status_code in (429, 502, 503, 504)
                        )
                    raw = bytearray()
                    async for chunk in response.aiter_bytes():
                        raw.extend(chunk)
                        # 과도하게 큰 후보 응답을 읽는 중단점을 둔다.
                        if len(raw) > 256 * 1024:
                            raise CoordinationError("CONTEXT_TOO_LARGE", 502)

            payload = json.loads(raw)
            # Keep only fields used to display and select first-stage candidates.
            candidates = [
                {key: value for key, value in candidate.items() if key in CommuteCandidate.model_fields}
                for candidate in payload["candidates"]
            ] if isinstance(payload["candidates"], list) else payload["candidates"]
            return CommuteRecommendation.model_validate({
                "stage": payload["stage"],
                "candidates": candidates,
            })
        except httpx.TimeoutException:
            raise CoordinationError("SPRING_TIMEOUT", 504, True) from None
        except httpx.HTTPError:
            raise CoordinationError("SPRING_UNAVAILABLE", 503, True) from None
        except (ValueError, TypeError, KeyError, AttributeError):
            raise CoordinationError("SPRING_CONTEXT_INVALID", 502) from None
