"""선택 매물 없이 희망 지역과 온보딩 조건으로 주거정책 후보를 찾는다.

python -m policy_agent.profile_matcher --demo
python -m policy_agent.profile_matcher --region "서울 노원구" --age 26 --lease-type MONTHLY
python -m policy_agent.profile_matcher --saved
"""
import argparse
import asyncio
import json
import os
import re
from datetime import date
from getpass import getpass

import httpx
from pydantic import ValidationError

from app.orchestration.broad_regions import normalize_broad_region
from app.orchestration.errors import CoordinationError
from app.orchestration.gateway import map_snapshot, origin
from app.orchestration.models import BroadRegion, Conditions, Policy, PolicyResult
from policy_agent import matching
from policy_agent.service import read_library


def from_onboarding(raw):
    """기존 총괄과 같은 나이·지역·금액 변환을 사용한다. 소득 등은 사용하지 않는다."""
    if raw is None:
        raw = {}
    if not isinstance(raw, dict):
        raise ValueError("온보딩 조건 형식을 확인하세요.")
    fields = ("birthDate", "targetRegions", "dealType", "homeless", "depositBudget", "rentBudget")
    values = {k: raw[k] for k in fields if k in raw}
    try:
        context = map_snapshot(values, {}, [])
    except (AttributeError, ValueError, TypeError, ArithmeticError):
        raise ValueError("생년월일과 온보딩 조건을 확인하세요.") from None
    return context.conditions, context.target_regions


def budget_checks(text, user):
    """예산은 계약가가 아니다. 거주기준에 명시된 한도와 비교할 사항만 안내한다."""
    line = re.search(r"\(거주기준\)\s*([^\n(]+)", text)
    if not line:
        return []
    checks = []
    for name, raw, op in matching.LIMIT.findall(line[1])[:2]:
        if not re.fullmatch(r"\d{1,8}|\d{1,3}(?:,\d{3}){1,2}", raw):
            continue
        budget = user.deposit_won if name == "보증금" else user.monthly_rent_won
        if budget is None:
            continue
        cap = int(raw.replace(",", "")) * 10_000
        note = "예산 상한보다 낮은 금액으로 계약해야 할 수 있어요." if (
            budget > cap or (budget == cap and op == "미만")
        ) else "계약할 때 실제 금액을 확인하세요."
        checks.append(f"공고의 {name} 기준은 {cap:,}원 {op}입니다. {note}")
    return checks


def score_notice(item, user, area, today):
    if item.source not in {"youth", "lh"}:
        return None
    title = re.sub(r"\s+", "", item.title)
    if not matching.HOUSING.search(title):
        return None
    if item.source == "lh":
        item = matching.matching_complexes(item, area)
        if not item:
            return None
    region_points = matching.region_score(item, area)
    schedule = matching.application_check(item, today)
    evidence = matching.evidence_for(item)
    if not region_points or not schedule or not evidence:
        return None

    score = region_points + schedule[0]
    checks = [f"희망 지역 {area} 기준으로 찾았어요. 주민등록지와 거주 기간 요건을 확인하세요.",
              schedule[1]]
    text = (item.eligibility or "").strip()
    if item.source == "youth":
        # Spring이 온통청년 연령 범위를 첫 줄에 명시한 경우에만 비교한다.
        age = matching.AGE.match(text)
        if age and 0 <= int(age[1]) <= int(age[2]) <= 120:
            low, high = map(int, age.groups())
            if user.age_years is not None:
                if not low <= user.age_years <= high:
                    return None
                score += 2
                checks.append(f"현재 만 나이가 {low}~{high}세 범위에 들어요. 공고의 산정 기준일을 확인하세요.")
            else:
                checks.append(f"만 {low}~{high}세 대상입니다. 생년월일을 입력하면 비교할 수 있어요.")
        else:
            checks.append("연령 기준은 공고에서 확인하세요.")

        both = re.search(r"전[·ㆍ/]?월세|전세.*월세|월세.*전세", title)
        requested = {"MONTHLY": "월세", "JEONSE": "전세"}.get(user.lease_type)
        if requested and not both and ("월세" in title or "전세" in title):
            if requested not in title:
                return None
            score += 2
            checks.append(f"희망 계약 유형인 {requested} 관련 공고입니다.")
        if "무주택" in text:
            if user.homeless == "no":
                score -= 10
                checks.append("입력한 주택 보유 상태와 무주택 요건이 다를 수 있어요.")
            else:
                checks.append("무주택 확인 범위가 본인인지 세대 전체인지 확인하세요.")
        checks.extend(budget_checks(text, user))
    else:
        # LH 한 공고 안에 여러 모집 계층이 있을 수 있어 연령 하나로 제외하지 않는다.
        checks.append("LH 모집 공고입니다. 신청 계층별 연령과 단지별 요건을 확인하세요.")
        targets = (item.lhDisplay or {}).get("targets")
        if isinstance(targets, list):
            names = [s.strip() for s in targets if isinstance(s, str) and s.strip()]
            if names:
                checks.append("자동 추출 대상 예시 · " + ", ".join(names[:4])[:90])
    if "소득" in text or item.source == "lh":
        checks.append("소득·자산 기준과 산정 대상은 별도로 확인하세요.")
    checks.append("신청 전 공고 원문에서 예외와 중복 수급 제한을 확인하세요.")
    return score, Policy(id=item.id, title=item.title, eligibility="needs_check",
                         evidence=[evidence], checks=checks)


def recommend_profile(items: list, conditions: Conditions, target_regions: list[BroadRegion],
                      *, limit: int = 5) -> dict:
    """총괄에서 context.conditions와 context.target_regions를 각각 전달할 수 있다."""
    if not 1 <= limit <= 20:
        raise ValueError("추천 개수는 1~20개로 지정하세요.")
    areas = list(dict.fromkeys(f"{r.sido} {r.sigungu}".strip() for r in target_regions))
    if not areas:
        return {"status": "needs_input", "missing_fields": ["targetRegions"], "data": None}
    ranked = []
    today = date.today()
    for row in items:
        try:
            item = matching.Notice.model_validate(row)
        except ValidationError:
            continue
        for order, area in enumerate(areas):
            try:
                pair = score_notice(item, conditions, area, today)
            except ValidationError:
                continue
            if pair:
                score, policy = pair
                ranked.append((score, order, policy))

    # 같은 공고가 여러 희망 지역에 해당해도 한 번만 표시한다.
    ranked.sort(key=lambda r: (-r[0], r[1], -r[2].evidence[0].as_of.toordinal(), r[2].id))
    selected, seen = {}, set()
    for _, _, policy in ranked:
        key = (re.sub(r"\s+", "", policy.title), str(policy.evidence[0].url))
        if policy.id in selected or key in seen:
            continue
        selected[policy.id] = policy
        seen.add(key)
        if len(selected) == limit:
            break
    if not selected:
        return {"status": "empty", "missing_fields": [], "data": None}
    result = PolicyResult(policies=list(selected.values()))
    return {"status": "ok", "missing_fields": [], "data": result.model_dump(mode="json")}


async def load_saved(spring, token, *, transport=None):
    """본인 조건만 읽는다. 사용자 토큰은 공개 정책 API에 전달하지 않는다."""
    token = token.strip().removeprefix("Bearer ").strip()
    if not token or not token.isascii() or not token.isprintable() or " " in token:
        raise ValueError("본인의 로그인 토큰을 확인하세요.")
    async with httpx.AsyncClient(base_url=origin(spring), transport=transport, trust_env=False,
                                 follow_redirects=False, timeout=6) as client:
        response = await client.get("/api/my/state/conditions",
                                    headers={"Authorization": f"Bearer {token}"})
        response.raise_for_status()
        return from_onboarding(response.json())


async def fetch_recommendations(spring, conditions, targets, *, limit=5, transport=None):
    items = []
    if targets:
        items = await read_library(origin(spring) + "/api/housing-policies/library", transport)
    return recommend_profile(items, conditions, targets, limit=limit)


def demo():
    """실서비스의 정책·사용자와 구별되는 가상 데이터."""
    raw = {"birthDate": {"y": str(date.today().year - 26), "m": "01", "d": "01"},
           "targetRegions": [{"sido": "서울특별시", "sigungu": "노원구"}],
           "dealType": "월세", "depositBudget": 1000, "rentBudget": 50, "homeless": "yes"}
    row = dict(id="sample-1", source="youth", title="[예시] 청년 월세 지원", region="서울 노원구",
               status="상시", originalUrl="https://www.youthcenter.go.kr/", updatedAt="2024-01-01",
               eligibility="연령: 19~39세\n무주택·소득 확인\n(거주기준) 보증금 1,000만원 이하 월세 60만원 이하")
    return [row, row | dict(id="sample-2", title="[예시] 해운대구 월세 지원", region="부산 해운대구"),
            row | dict(id="sample-3", title="[예시] 연령 제한 월세 지원", eligibility="연령: 30~39세"),
            row | dict(id="sample-4", title="[예시] 별도 주택 모집", source="lh",
                       region="서울특별시", eligibility="", originalUrl="https://apply.lh.or.kr/",
                       lhDisplay={"targets": ["대학생", "청년"]})], raw


async def run(args):
    if args.demo:
        rows, raw = demo()
        user, targets = from_onboarding(raw)
        if args.age is not None:
            user.age_years = args.age
        return recommend_profile(rows, user, targets, limit=args.limit)
    spring = origin(args.spring_origin)
    if args.saved:
        token = getpass(f"{spring} 본인 로그인 토큰 입력 (화면에 표시되지 않음): ")
        user, targets = await load_saved(spring, token)
    else:
        regions = [normalize_broad_region(r) for r in args.region]
        if not all(regions) or len(regions) > 5:
            raise ValueError("등록된 시도·시군구를 최대 5개까지 입력하세요.")
        targets = [BroadRegion.model_validate(r) for r in regions]
        user = Conditions(age_years=args.age, lease_type=args.lease_type, homeless=args.homeless,
                          deposit_won=args.deposit_won, monthly_rent_won=args.monthly_rent_won)
    return await fetch_recommendations(spring, user, targets, limit=args.limit)


def main():
    parser = argparse.ArgumentParser(description="희망 지역 기반 주거정책 사전 추천")
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--demo", action="store_true", help="가상 사용자와 예시 공고로 실행")
    mode.add_argument("--saved", action="store_true", help="인증된 Spring 온보딩 정보 사용")
    mode.add_argument("--region", action="append", help="희망 지역. 여러 지역은 옵션을 반복")
    parser.add_argument("--age", type=int)
    parser.add_argument("--lease-type", choices=["MONTHLY", "JEONSE"])
    parser.add_argument("--homeless", choices=["yes", "no"])
    parser.add_argument("--deposit-won", type=int)
    parser.add_argument("--monthly-rent-won", type=int)
    parser.add_argument("--limit", type=int, choices=range(1, 21), default=5)
    parser.add_argument("--spring-origin", default=os.getenv("MARU_SPRING_ORIGIN", "http://127.0.0.1:8080"))
    parser.add_argument("--json", action="store_true")
    args = parser.parse_args()
    if args.saved and args.age is not None:
        parser.error("저장된 조건을 사용할 때는 나이를 따로 지정하지 마세요.")
    if not args.region and any(x is not None for x in (args.lease_type, args.homeless,
                                                      args.deposit_won, args.monthly_rent_won)):
        parser.error("수동 조건은 --region과 함께 사용하세요.")
    try:
        result = asyncio.run(run(args))
    except CoordinationError as exc:
        parser.error(f"{exc.code} · Spring 정책 자료실을 확인하세요.")
    except httpx.HTTPStatusError as exc:
        parser.error(f"온보딩 조회 HTTP {exc.response.status_code} · 로그인 상태를 확인하세요.")
    except httpx.RequestError:
        parser.error("Spring 연결 및 응답 시간을 확인하세요.")
    except ValidationError:
        parser.error("나이, 예산, 지역 형식을 확인하세요.")
    except ValueError as exc:
        parser.error(str(exc))
    if args.json:
        print(json.dumps(result, ensure_ascii=False, indent=2))
    elif result["status"] == "needs_input":
        print("희망 거주 지역을 먼저 선택해 주세요.")
    elif result["status"] == "empty":
        print("현재 조건에 맞는 정책 후보를 찾지 못했어요.")
    else:
        print("정책 후보 · 신청 자격 확인 필요")
        for i, policy in enumerate(result["data"]["policies"], 1):
            print(f"\n[{i}] {policy['title']}")
            for check in policy["checks"]:
                print("-", check)
            evidence = policy["evidence"][0]
            print(f"자료 기준일 {evidence['as_of']} · {evidence['url']}")


if __name__ == "__main__":
    main()
