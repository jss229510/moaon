"""온보딩 기본정보로 만드는 1단계 전달 준비안. 외부 호출은 하지 않는다."""
from .models import Context, FirstStageHousingConditions, FirstStagePreparation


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
