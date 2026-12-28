import hmac
import os
from typing import Annotated

from fastapi import APIRouter, Header
from pydantic import BaseModel, ConfigDict, Field, StringConstraints

from app.orchestration.errors import CoordinationError
from journey_agent.preference_agent import (
    CardId,
    PreferenceSuggestion,
    WalkMinutes,
    interpret_preferences,
)


class PreferenceRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    message: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=140)]
    current_walk_minutes: Annotated[dict[CardId, WalkMinutes], Field(max_length=4)] = Field(default_factory=dict)


def create_preference_router(service_token: str) -> APIRouter:
    """Spring과 공유하는 서비스 토큰으로 접근할 수 있는 생활선호 해석 경로를 등록한다."""
    router = APIRouter(prefix="/internal/ai/v1/journey")

    @router.post("/preferences", response_model=PreferenceSuggestion)
    async def preferences(
        request: PreferenceRequest,
        authorization: Annotated[str, Header()] = "",
    ) -> PreferenceSuggestion:
        if len(service_token) < 32:
            raise CoordinationError("SERVICE_NOT_CONFIGURED", 503)
        expected = f"Bearer {service_token}".encode()
        if not hmac.compare_digest(authorization.encode(), expected):
            raise CoordinationError("SERVICE_AUTH_REQUIRED", 401)
        return await interpret_preferences(
            request.message,
            api_key=os.environ.get("OPENAI_API_KEY", ""),
            model=os.environ.get("MOAON_OPENAI_MODEL", "gpt-4.1-mini"),
            current_walk_minutes=request.current_walk_minutes,
        )

    return router
