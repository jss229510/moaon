"""실제 DB 없이 1단계 실거래 위임 계약을 검증한다."""
import asyncio
from unittest.mock import AsyncMock

import pytest

from app.orchestration.errors import CoordinationError
from journey_agent.direct_listings import ListingQuery, find_listings


def test_chat_rent_overrides_profile_only_for_this_search():
    search = AsyncMock(return_value={"listings": []})
    profile = {"region": "종로구", "rent": 400000, "deposit": 10000000, "room": "ONE_ROOM"}
    asyncio.run(find_listings(ListingQuery(region="부평구", rent_manwon=60), profile, search))
    search.assert_awaited_once_with("부평구", {"leaseType": "MONTHLY", "maxMonthlyRentWon": 600000,
                                         "maxDepositWon": 10000000, "roomType": "ONE_ROOM"})
    assert profile["rent"] == 400000


def test_workplace_does_not_replace_missing_residential_area():
    search = AsyncMock()
    result = asyncio.run(find_listings(ListingQuery(), {"workplace": "부평구"}, search))
    assert result["needs_region"]
    search.assert_not_awaited()


def test_rejects_over_budget_spring_row():
    row = {"id": "sample", "sourceKind": "RENTAL_TRANSACTION", "leaseType": "MONTHLY",
           "depositWon": 5000000, "monthlyRentWon": 600001}
    with pytest.raises(CoordinationError):
        asyncio.run(find_listings(ListingQuery(rent_manwon=60), {"region": "부평구"},
                                  AsyncMock(return_value={"listings": [row]})))
