"""지역·예산 검색을 담당한다. 사용자 인증은 총괄이 관리하고 허용된 실거래 조회만 전달한다."""
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from app.orchestration.errors import CoordinationError


class ListingQuery(BaseModel):
    model_config = ConfigDict(extra="forbid")
    region: str | None = Field(default=None, max_length=80)
    lease: Literal["MONTHLY", "JEONSE"] | None = None
    rent_manwon: int | None = Field(default=None, ge=0, le=1_000_000, strict=True)
    deposit_manwon: int | None = Field(default=None, ge=0, le=10_000_000, strict=True)


async def find_listings(query, profile, search):
    """이번 대화에서 명시한 조건을 우선 적용한다. 저장된 근무지를 거주지로 추정하지 않는다."""
    region = query.region or profile.get("region")
    if not region:
        return {"listings": [], "needs_region": True, "partial": False}
    lease = query.lease or ("MONTHLY" if query.rent_manwon is not None else profile.get("lease")) or "MONTHLY"
    rent = query.rent_manwon * 10000 if query.rent_manwon is not None else profile.get("rent")
    deposit = query.deposit_manwon * 10000 if query.deposit_manwon is not None else profile.get("deposit")
    housing = {"leaseType": lease, "maxDepositWon": deposit, "maxMonthlyRentWon": rent if lease == "MONTHLY" else None,
               "roomType": profile.get("room")}
    data = await search(region, housing)
    if not isinstance(data, dict) or not isinstance(data.get("listings"), list):
        raise CoordinationError("AGENT_SCHEMA_INVALID", 502)
    for row in data["listings"]:
        if not isinstance(row, dict) or row.get("sourceKind") != "RENTAL_TRANSACTION" or not row.get("id") or row.get("leaseType") != lease:
            raise CoordinationError("AGENT_SCHEMA_INVALID", 502)
        for key, cap in (("depositWon", deposit), ("monthlyRentWon", housing["maxMonthlyRentWon"])):
            amount = row.get(key)
            if type(amount) is not int or amount < 0 or (cap is not None and amount > cap):
                raise CoordinationError("AGENT_SCHEMA_INVALID", 502)
    return data
