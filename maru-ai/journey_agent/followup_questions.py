"""같은 후보의 순위가 달라질 때만 도보시간 후속질문 하나를 고른다."""
from collections.abc import Collection, Sequence
from copy import deepcopy
from dataclasses import dataclass
from typing import Awaitable, Callable

import httpx
from pydantic import ValidationError

from app.orchestration.errors import CoordinationError
from journey_agent.ranking_explanation import WalkTarget
from journey_agent.walking_sensitivity import (
    SpringRankingSnapshot,
    WalkingSensitivity,
    analyze_walking_change,
)


@dataclass(frozen=True)
class WalkingQuestionOption:
    criterion: str
    label: str
    default_minutes: WalkTarget
    alternative_minutes: WalkTarget


@dataclass(frozen=True)
class WalkingFollowup:
    criterion: str
    question: str
    choices: tuple[int, int]
    comparison: WalkingSensitivity


async def choose_walking_followup(
    final_request: dict,
    baseline_response: dict,
    options: Sequence[WalkingQuestionOption],
    handled_criteria: Collection[str],
    recommend: Callable[[dict], Awaitable[dict]],
) -> WalkingFollowup | None:
    """Spring 기본 도보 기준으로 계산한 순위를 바탕으로 아직 답하지 않은 항목을 비교한다."""
    if final_request.get("stage") != "FINAL":
        return None
    baseline = SpringRankingSnapshot.model_validate(baseline_response)
    ranked_candidates = [item for item in baseline.candidates if item.rank is not None]
    if len(ranked_candidates) < 2 or not any(item.rank == 1 for item in ranked_candidates):
        return None

    explicit_limits = final_request.get("maxWalkMinutes") or {}
    excluded = set(baseline.excludedConfirmedCriteria)
    already_handled = set(handled_criteria) | set(explicit_limits)
    selected = set(final_request.get("preferences") or [])
    priority = {criterion: i for i, criterion in enumerate(final_request.get("preferenceOrder") or [])}

    for option in sorted(options, key=lambda item: priority.get(item.criterion, len(priority))):
        key = option.criterion
        if key not in selected or key in already_handled or key in excluded:
            continue
        already_handled.add(key)

        # 사용자 요청은 그대로 두고 비교용 요청에 실제 적용된 기본 도보시간을 넣는다.
        probe_request = deepcopy(final_request)
        probe_request["maxWalkMinutes"] = {**explicit_limits, key: option.default_minutes}
        try:
            comparison = await analyze_walking_change(
                probe_request, baseline_response, key, option.alternative_minutes, recommend,
            )
        except (CoordinationError, ValidationError, TimeoutError, httpx.HTTPError):
            continue
        if comparison.status == "not_comparable" or not any(
            change.previous_rank != change.revised_rank for change in comparison.changes
        ):
            continue

        first, second = sorted((option.default_minutes, option.alternative_minutes))
        return WalkingFollowup(
            criterion=key,
            question=f"{option.label}까지 걸어서 몇 분까지 괜찮으세요?",
            choices=(first, second),
            comparison=comparison,
        )
    return None
