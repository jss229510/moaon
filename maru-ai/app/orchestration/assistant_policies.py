# 저장된 내 정보와 공개 정책 자료를 서버 안에서만 비교해, 확인해 볼 정책을 고른다.
"""Profile-based policy picks for the My Page assistant. No model call: profile values never leave this server."""
import re
from typing import Literal

from pydantic import BaseModel

from policy_agent.matching import AGE, local_area, province, recommend, region_from_address, Notice
from policy_agent.service import read_library

from .gateway import Principal, SpringGateway
from .models import Context, Property

LIMIT = 3
# 개인이 신청하는 지원이 아니라 기관이 진행하는 사업이다.
ADMIN_WORK = re.compile(r"시스템|정보\s*전달|상담\s*서비스|실태\s*조사|시설\s*운영|구축|홍보|포털|개선$|펀드\s*투자|출자")
# 해당하는지 알 수 없는 특정 대상 전용 정책은 누구나 확인할 수 있는 정책 뒤에 둔다.
SPECIAL_GROUP = re.compile(r"신혼|신생아|한부모|다자녀|자립준비|전세사기|전세피해|대학생|고령자|장애인")
# 모든 정책에 똑같이 붙는 확인 문구는 카드마다 반복하지 않고 답변에서 한 번만 안내한다.
COMMON_CHECK = re.compile(r"시군구와 주민등록지 요건|^현재 접수 여부|^기존 지원과 중복|^자동 추출")


class PolicyPick(BaseModel):
    id: str
    title: str
    url: str
    checks: list[str]


class PolicyPicks(BaseModel):
    status: Literal["ok", "empty", "needs_region"]
    # basis는 화면에만 보여 준다. 답변 문장에 넣으면 다음 질문의 대화 기록으로 OpenAI에 전달된다.
    basis: list[str]
    missing: list[str]
    topic_matched: bool
    items: list[PolicyPick]


def _home(context: Context) -> tuple[Property | None, str]:
    """선택한 집, 찾는 동네, 희망 지역 순서로 기준 지역을 정한다."""
    chosen = next((home for home in context.properties if home.id == context.selected_property_id), None)
    if chosen and chosen.region and chosen.source_kind != "SAMPLE":
        return chosen, "선택한 집"
    targets = [f"{item.sido} {item.sigungu}".strip() for item in context.target_regions]
    for address, label in [(context.conditions.region, "찾는 동네"), *((target, "희망 지역") for target in targets)]:
        region = region_from_address(address) or province(address)
        if region:
            # 예산은 실제 계약 금액이 아니므로 보증금·월세 기준 비교에 쓰지 않는다.
            return Property(id="profile", title="내 조건", region=region), label
    return None, ""


def _fits(notice: Notice, region: str, age: int | None) -> bool:
    local, districts = local_area(notice), region.split()[1:]
    elsewhere = local and districts and local.endswith(("시", "군")) and local not in districts
    # 나이 범위가 적힌 공고는 recommend가 비교한다. 범위가 없는 청년 공고는 40세부터 뺀다.
    too_old = age is not None and age >= 40 and "청년" in notice.title and not AGE.match((notice.eligibility or "").strip())
    return not elsewhere and not too_old and not ADMIN_WORK.search(notice.title)


def pick_policies(items: list, context: Context, topic: str | None = None, excluded: list[str] = ()) -> PolicyPicks:
    user = context.conditions
    home, label = _home(context)
    basis = [f"{home.region} ({label})"] if home else []
    if user.age_years is not None:
        basis.append(f"만 {user.age_years}세")
    if user.lease_type:
        basis.append({"MONTHLY": "월세 희망", "JEONSE": "전세 희망"}[user.lease_type])
    if user.homeless:
        basis.append("무주택" if user.homeless == "yes" else "주택 보유")
    missing = [name for name, value in (("생년월일", user.age_years), ("계약 유형", user.lease_type), ("무주택 여부", user.homeless)) if value is None]
    if not home:
        return PolicyPicks(status="needs_region", basis=basis, missing=["희망 지역", *missing], topic_matched=False, items=[])

    notices = {raw["id"]: raw for raw in items if isinstance(raw, dict) and isinstance(raw.get("id"), str)}
    found = [policy for policy in recommend(items, home, user, limit=40, topic=topic, excluded_topics=excluded)
             if _fits(Notice.model_validate(notices[policy.id]), home.region, user.age_years)]
    key = (topic or "").replace(" ", "")
    found.sort(key=lambda policy: (bool(key) and key not in policy.title.replace(" ", ""), bool(SPECIAL_GROUP.search(policy.title))))
    picks = [PolicyPick(id=policy.id, title=policy.title, url=str(policy.evidence[-1].url),
                        checks=[check for check in policy.checks if not COMMON_CHECK.search(check)][:3]) for policy in found[:LIMIT]]
    return PolicyPicks(status="ok" if picks else "empty", basis=basis, missing=missing,
                       topic_matched=not key or any(key in pick.title.replace(" ", "") for pick in picks), items=picks)


async def find_policies(gateway: SpringGateway, who: Principal, topic: str | None, excluded: list[str]) -> PolicyPicks:
    context = await gateway.snapshot(who)
    items = await read_library(gateway.base_url + "/api/housing-policies/library", gateway.transport)
    return pick_policies(items, context, topic, excluded)


def describe(picks: PolicyPicks, topic: str | None) -> str:
    """개인 조건을 넣지 않은 고정 문구만 만든다."""
    if picks.status == "needs_region":
        return "정책을 고르려면 지역 정보가 필요해요. 내 이사 조건에서 희망 지역을 입력한 뒤 다시 물어봐 주세요."
    if picks.status == "empty":
        return "저장된 정보와 맞는 신청 가능 공고를 찾지 못했어요. 주거지원 정책 화면에서 조건을 바꿔 찾아보세요."
    lead = "" if picks.topic_matched else f"제목에 '{topic}'이 들어간 공고는 없어서 다른 정책을 골랐어요. "
    return (f"{lead}저장된 내 정보로 확인해 볼 만한 정책 {len(picks.items)}건을 골랐어요. "
            "받을 수 있다고 확정된 것은 아니에요. 접수 기간, 소득 기준, 중복 지원 여부를 원문에서 꼭 확인해 주세요.")
