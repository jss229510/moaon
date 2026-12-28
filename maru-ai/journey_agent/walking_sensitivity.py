"""도보시간 기준 하나를 바꿔 Spring이 반환한 동네 순위를 비교한다."""
from copy import deepcopy
from dataclasses import dataclass
from typing import Annotated, Awaitable, Callable, Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

from journey_agent.ranking_explanation import Label, Score, WalkTarget


class SpringRankedNeighborhood(BaseModel):
    model_config = ConfigDict(extra="ignore", strict=True)

    regionCode: Annotated[str, Field(min_length=1, max_length=20)]
    name: Label
    status: Literal["MATCHED", "NEEDS_REVIEW", "NOT_MATCHED"]
    rank: Annotated[int, Field(strict=True, ge=1)] | None
    totalScore: Score | None

    @model_validator(mode="after")
    def check_confirmed_rank(self):
        if self.rank is not None and (self.status != "MATCHED" or self.totalScore is None):
            raise ValueError("순위가 확정된 후보는 조건을 충족해야 하며 점수가 있어야 합니다.")
        return self


class SpringRankingSnapshot(BaseModel):
    model_config = ConfigDict(extra="ignore", strict=True)

    stage: Literal["FINAL"]
    candidates: list[SpringRankedNeighborhood]
    excludedConfirmedCriteria: list[str]

    @model_validator(mode="after")
    def check_unique_candidates(self):
        if len({item.regionCode for item in self.candidates}) != len(self.candidates):
            raise ValueError("Spring 응답에 같은 동네 후보가 중복되었습니다.")
        return self


@dataclass(frozen=True)
class RankChange:
    region_code: str
    name: str
    previous_rank: int
    revised_rank: int
    previous_score: int
    revised_score: int


@dataclass(frozen=True)
class WalkingSensitivity:
    previous_minutes: int
    revised_minutes: int
    status: Literal["leader_changed", "leader_unchanged", "not_comparable"]
    previous_leaders: tuple[str, ...]
    revised_leaders: tuple[str, ...]
    changes: tuple[RankChange, ...] = ()
    reason: Literal["rank_unavailable", "candidate_set_changed", "criteria_changed"] | None = None


async def analyze_walking_change(
    final_request: dict,
    baseline_response: dict,
    criterion: str,
    revised_minutes: WalkTarget,
    recommend: Callable[[dict], Awaitable[dict]],
) -> WalkingSensitivity:
    """확정된 도보시간 기준 하나만 바꿔 다시 계산하고 Spring의 순위 응답을 비교한다."""
    if final_request.get("stage") != "FINAL" or criterion not in (final_request.get("preferences") or []):
        raise ValueError("선택한 생활선호 항목과 Spring FINAL 추천 요청이 필요합니다.")
    previous_minutes = (final_request.get("maxWalkMinutes") or {}).get(criterion)
    for value in (previous_minutes, revised_minutes):
        if type(value) is not int or not 1 <= value <= 999:
            raise ValueError("기존 도보시간과 변경할 도보시간은 모두 1~999 사이의 정수여야 합니다.")
    if previous_minutes == revised_minutes:
        raise ValueError("도보시간 기준이 기존과 같습니다.")

    baseline = SpringRankingSnapshot.model_validate(baseline_response)
    revised_request = deepcopy(final_request)
    revised_request["maxWalkMinutes"][criterion] = revised_minutes
    revised = SpringRankingSnapshot.model_validate(await recommend(revised_request))

    before = {item.regionCode: item for item in baseline.candidates if item.rank is not None}
    after = {item.regionCode: item for item in revised.candidates if item.rank is not None}
    previous_first = sorted(code for code, item in before.items() if item.rank == 1)
    revised_first = sorted(code for code, item in after.items() if item.rank == 1)
    previous_leaders = tuple(before[code].name for code in previous_first)
    revised_leaders = tuple(after[code].name for code in revised_first)

    if not previous_first or not revised_first:
        reason = "rank_unavailable"
    elif before.keys() != after.keys():
        reason = "candidate_set_changed"
    elif set(baseline.excludedConfirmedCriteria) != set(revised.excludedConfirmedCriteria):
        reason = "criteria_changed"
    else:
        reason = None
    if reason:
        return WalkingSensitivity(
            previous_minutes, revised_minutes, "not_comparable",
            previous_leaders, revised_leaders, reason=reason,
        )

    changes = tuple(
        RankChange(code, after[code].name, old.rank, after[code].rank, old.totalScore, after[code].totalScore)
        for code, old in sorted(before.items(), key=lambda entry: (entry[1].rank, entry[0]))
        if old.rank != after[code].rank or old.totalScore != after[code].totalScore
    )
    return WalkingSensitivity(
        previous_minutes, revised_minutes,
        "leader_unchanged" if previous_first == revised_first else "leader_changed",
        previous_leaders, revised_leaders, changes,
    )
