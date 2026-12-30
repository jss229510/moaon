"""Spring의 선택 매물과 프로젝트의 온통청년 시군구 코드를 대조한다."""
import json
import re
from pathlib import Path

import httpx

from app.orchestration.gateway import map_snapshot, origin
from policy_agent import matching, profile_matcher, region_scope, youth_chunker
from policy_agent.service import read_library


ROOT = Path(__file__).resolve().parents[2]
POLICIES = ROOT / "ai_policy/data/processed/merged_policies.json"


def policy_codes(row):
    raw = row.get("zipCd")
    if not isinstance(raw, str):
        return ()
    return tuple(dict.fromkeys(v.strip() for v in raw.split(",") if re.fullmatch("[0-9]{5}", v.strip())))


def catalog():
    policies = json.loads(POLICIES.read_text(encoding="utf-8-sig"))
    codes = {"youth-" + r["plcyNo"]: policy_codes(r) for r in policies if r.get("plcyNo")}
    return region_scope.load_areas(), codes


def supplement_codes(rows, codes):
    """통합본에 없는 ID만 색인 입력본과 대조한다. 같은 제목의 다른 정책이나 과거 버전은 제외한다."""
    missing = {r["id"]: r for r in rows if isinstance(r, dict) and r.get("source") == "youth"
               and r.get("id") and r["id"] not in codes}
    if not missing:
        return codes
    try:
        snapshot = json.loads(youth_chunker.SOURCE.read_text(encoding="utf-8-sig"))
    except (OSError, UnicodeError, json.JSONDecodeError):
        # 선택적인 보완 파일을 읽지 못해도 통합본의 코드로 계속 대조한다.
        return codes
    if not isinstance(snapshot, list):
        return codes
    extra = {}
    for raw in snapshot:
        if not isinstance(raw, dict):
            continue
        key = "youth-" + str(raw.get("plcyNo", ""))
        row = missing.get(key)
        if (row and row.get("title") and row["title"] == raw.get("plcyNm")
                and row.get("updatedAt") and row["updatedAt"] == raw.get("lastMdfcnDt")):
            extra[key] = policy_codes(raw)
    return codes | extra


def district_rows(rows, addresses, areas, codes):
    """시도 단위로 축약되기 전의 코드를 사용한다. 다른 희망 지역으로 바꿔 추천하지 않는다."""
    scopes = region_scope.policy_scopes(areas)
    allowed = {}
    for address in addresses:
        parts = address.split()
        city, district = matching.province(address), parts[1:]
        if not city:
            continue
        selected_codes = {code for code, (province, name) in areas.items()
                          if city == province and name.split()[:len(district)] == district}
        for code, covered in scopes.items():
            if selected_codes & covered:
                allowed.setdefault(code, []).append(" ".join([city, *district]))
    kept, unknown = [], 0
    for row in rows:
        if not isinstance(row, dict):
            continue
        if row.get("source") != "youth":
            kept.append(row)
            continue
        scope = codes.get(row.get("id"), ())
        names = list(dict.fromkeys(name for c in scope for name in allowed.get(c, ())))
        if names:
            kept.append({**row, "region": ", ".join(names)})
        elif not scope or not allowed or any(c not in scopes for c in scope):
            unknown += 1
    return kept, unknown


def filter_library(rows, addresses):
    """CLI와 총괄 모두 상위 후보를 고르기 전에 같은 지역 대조를 수행한다."""
    if not any(isinstance(r, dict) and r.get("source") == "youth" for r in rows):
        return rows, 0
    areas, codes = catalog()
    return district_rows(rows, addresses, areas, supplement_codes(rows, codes))


def selected(journey):
    """검색 지역은 매물을 찾는 키로만 사용한다. 지역은 선택 매물 주소에서 가져온다."""
    if journey is None:
        return None, None
    if not isinstance(journey, dict):
        raise ValueError("잘못된 이사 여정")
    area = journey.get("area") or {}
    regions = journey.get("regions") or {}
    if not isinstance(area, dict) or not isinstance(regions, dict):
        raise ValueError("잘못된 지역 목록")
    key = " ".join(str(area.get(k) or "") for k in ("city", "name")).strip()
    group = regions.get(key) if key else None
    if not isinstance(group, dict) or not group.get("selectedId"):
        return None, None
    uid = group["selectedId"]
    homes = [h for h in (group.get("homes") or []) if isinstance(h, dict) and h.get("id") == uid]
    if len(homes) != 1:
        return None, None
    item = homes[0]
    # 매물명과 다른 매물, 사용자 문서는 정책 추천에 필요하지 않다.
    subset = dict(area=area, regions={key: dict(selectedId=uid, homes=[{**item, "title": "선택 매물"}])})
    context = map_snapshot({}, subset, [], address_region=matching.region_from_address)
    home = context.properties[0]
    return home, home.lease_type


async def load(spring, token, *, use_home=False, transport=None):
    """토큰은 본인 조건과 여정 조회에만 쓴다. 공개 자료실 요청과 분리한다."""
    spring = origin(spring)
    token = token.strip().removeprefix("Bearer ").strip()
    user, targets = await profile_matcher.load_saved(spring, token, transport=transport)
    home = None
    info = {"mode": "home" if use_home else "profile"}
    if use_home:
        async with httpx.AsyncClient(base_url=spring, transport=transport, trust_env=False,
                                     follow_redirects=False, timeout=6) as client:
            response = await client.get("/api/my/state/journey", headers={"Authorization": "Bearer " + token})
            response.raise_for_status()
        home, lease = selected(response.json())
        if not home or not home.region:
            info["missing"] = "selected_property_region" if home else "selected_property"
            return [], user, targets, home, info
        # 회원가입 때 선택한 계약 유형을 매물의 실제 계약 유형으로 간주하지 않는다.
        user = user.model_copy(update={"lease_type": lease})
        info.update(region=home.region, source_kind=home.source_kind, lease=lease,
                    deposit_known=home.deposit_won is not None, rent_known=home.monthly_rent_won is not None)
        addresses = [home.region]
    else:
        addresses = [f"{r.sido} {r.sigungu}".strip() for r in targets]
        if not addresses:
            info["missing"] = "targetRegions"
            return [], user, targets, None, info
    rows = await read_library(spring + "/api/housing-policies/library", transport)
    candidates, info["unknown_codes"] = filter_library(rows, addresses)
    return candidates, user, targets, home, info
