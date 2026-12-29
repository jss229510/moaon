"""실제 계정, Spring 서버, GPU 없이 사전 추천을 검증한다."""
import asyncio
from datetime import date

import httpx
import pytest

from app.orchestration.gateway import map_snapshot
from app.orchestration.models import PolicyResult
from policy_agent import profile_matcher as profile


def recommend(items, **overrides):
    _, raw = profile.demo()
    return profile.recommend_profile(items, *profile.from_onboarding(raw | overrides))


def test_demo_without_property():
    rows, raw = profile.demo()
    ctx = map_snapshot(raw, {}, [])
    assert not ctx.properties and ctx.selected_property_id is None
    result = profile.recommend_profile(rows, ctx.conditions, ctx.target_regions)
    assert result["status"] == "ok"
    policies = PolicyResult.model_validate(result["data"]).policies
    assert [p.id for p in policies] == ["sample-1", "sample-4"]
    assert all(p.eligibility == "needs_check" and p.evidence for p in policies)


def test_conditions_and_minimization():
    _, raw = profile.demo()
    user, regions = profile.from_onboarding(raw | {
        "income": {"amount": 500, "basis": "pre_tax"}, "optionalConsent": "agreed",
        "region": {"sido": "부산광역시", "sigungu": "해운대구"},
    })
    assert user.age_years == 26 and user.income_won is None
    assert user.deposit_won == 10_000_000 and user.monthly_rent_won == 500_000
    assert [r.sigungu for r in regions] == ["노원구"]


@pytest.mark.parametrize("age,expected", [(18, "empty"), (19, "ok"), (39, "ok"), (40, "empty")])
def test_age_boundaries(age, expected):
    rows, _ = profile.demo()
    birth = {"y": date.today().year - age, "m": 1, "d": 1}
    assert recommend(rows[:1], birthDate=birth)["status"] == expected


def test_unknown_age_is_not_eligibility():
    rows, _ = profile.demo()
    policy, = recommend(rows[:1], birthDate={})["data"]["policies"]
    assert policy["eligibility"] == "needs_check" and "생년월일" in " ".join(policy["checks"])


def test_no_fallback_to_work_or_current_region():
    rows, _ = profile.demo()
    result = recommend(rows, targetRegions=[], workRegion="서울 노원구", region="서울 노원구")
    assert result["status"] == "needs_input" and result["missing_fields"] == ["targetRegions"]
    assert recommend(rows, targetRegions=["서울 엉뚱구"])["status"] == "needs_input"


def test_multiple_regions_include_national_once_and_deduplicate():
    rows, _ = profile.demo()
    any_region = rows[0] | dict(id="all", region="전국", title="전국 주거 지원")
    result = recommend([any_region, *rows[:2], rows[0], rows[0] | {"id": "duplicate"}],
                       targetRegions=["서울 노원구", "부산 해운대구"])
    policies = result["data"]["policies"]
    # 같은 제목과 URL은 한 번만 노출하며 날짜와 점수가 같을 때 ID 오름차순이다.
    assert [p["id"] for p in policies] == ["duplicate", "sample-2", "all"]
    assert [p["title"] for p in policies] == [rows[0]["title"], rows[1]["title"], any_region["title"]]
    assert "해운대구" in policies[1]["checks"][0]


def test_budget_does_not_become_a_contract_and_home_ownership_is_conditional():
    rows, _ = profile.demo()
    policy, = recommend(rows[:1], rentBudget=100, homeless="no")["data"]["policies"]
    notes = " ".join(policy["checks"])
    assert "예산 상한" in notes and "주택 보유" in notes
    assert "기준을 벗어나요" not in notes


@pytest.mark.parametrize("change", [
    {"status": "마감"}, {"period": "20200101 ~ 20200102"}, {"title": "전세 대출"},
    {"originalUrl": "https://lh.or.kr.example.com"}, {"region": "서울 강남구"},
    {"updatedAt": "날짜 오류"}, {"title": "청년 취업 교육"},
])
def test_exclusions(change):
    rows, _ = profile.demo()
    assert recommend([rows[0] | change])["status"] == "empty"


def test_lh_uses_complex_and_does_not_assume_student_status():
    rows, _ = profile.demo()
    item = rows[-1] | {"eligibility": "연령: 60~70세\n다른 계층 별도 모집",
                       "benefit": "A단지\n서울특별시 강남구 예시로 123"}
    assert recommend([item])["status"] == "empty"
    policy, = recommend([item], targetRegions=["서울 강남구"])["data"]["policies"]
    assert policy["eligibility"] == "needs_check" and "계층별" in " ".join(policy["checks"])


def test_authenticated_conditions_and_public_library_are_separate():
    rows, raw = profile.demo()
    seen = []

    def handler(req):
        assert req.method == "GET" and not req.url.query and not req.content
        seen.append(req.url.path)
        if req.url.path == "/api/my/state/conditions":
            assert req.headers["Authorization"] == "Bearer test-only"
            return httpx.Response(200, json=raw)
        assert "authorization" not in req.headers
        return httpx.Response(200, json={"items": rows})

    async def run():
        spring = "http://localhost:8080"
        user, targets = await profile.load_saved(spring, "test-only", transport=httpx.MockTransport(handler))
        return await profile.fetch_recommendations(spring, user, targets, transport=httpx.MockTransport(handler))

    result = asyncio.run(run())
    assert result["status"] == "ok" and "test-only" not in str(result)
    assert seen == ["/api/my/state/conditions", "/api/housing-policies/library"]
