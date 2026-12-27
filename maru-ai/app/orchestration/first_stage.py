"""온보딩 기본정보로 만드는 1단계 전달 준비안. 외부 호출은 하지 않는다."""
from typing import Annotated, Literal

from pydantic import Field

from .models import BroadRegion, Context, Money
from .schema import Schema


class FirstStageHousingConditions(Schema):
    deposit_won: Money | None = None
    monthly_rent_won: Money | None = None
    lease_type: Literal["MONTHLY", "JEONSE"] | None = None
    room_types: Annotated[list[Literal["원룸", "1.5룸", "투룸"]], Field(max_length=3)] = Field(default_factory=list)
    target_regions: Annotated[list[BroadRegion], Field(max_length=5)] = Field(default_factory=list)


class FirstStagePreparation(Schema):
    status: Literal["ready", "needs_input"]
    # 근무 지역 자체만 출발 후보로 사용한다. 인접성·통근 적합성은 추측하지 않는다.
    candidates: Annotated[list[BroadRegion], Field(max_length=1)]
    candidate_basis: Literal["work_region"] = "work_region"
    housing_conditions: FirstStageHousingConditions
    missing_fields: list[Literal["work_region"]]


def prepare_first_stage(context: Context) -> FirstStagePreparation:
    conditions = context.conditions
    return FirstStagePreparation(
        status="ready" if context.work_region else "needs_input",
        candidates=[context.work_region] if context.work_region else [],
        housing_conditions=FirstStageHousingConditions(
            deposit_won=conditions.deposit_won, monthly_rent_won=conditions.monthly_rent_won,
            lease_type=conditions.lease_type, room_types=context.room_types,
            target_regions=context.target_regions,
        ),
        missing_fields=[] if context.work_region else ["work_region"],
    )
