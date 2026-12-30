"""온통청년 정책 코드와 프로젝트의 법정동 목록을 같은 시군구 단위로 대조한다."""

import json
from collections import defaultdict
from pathlib import Path

from policy_agent.matching import province


REGIONS = Path(__file__).resolve().parents[2] / "backend/src/main/resources/regional-candidates.json"


def load_areas():
    locations = json.loads(REGIONS.read_text(encoding="utf-8-sig"))["candidates"]
    return {r["regionCode"][:5]: (province(r["province"]), r["district"]) for r in locations}


def policy_scopes(areas):
    """정책 코드별로 대조 가능한 현재 시군구 코드를 묶는다. 구끼리는 합치지 않는다."""
    scopes = {code: {code} for code in areas}
    parents = defaultdict(set)
    for code, (sido, district) in areas.items():
        parts = district.split()
        # 천안시 동남구 44131, 서북구 44133 → 천안시 전체 44130.
        if len(parts) == 2 and parts[0].endswith("시") and parts[1].endswith("구"):
            parents[code[:4] + "0"].add(code)
        # 수집 데이터에 대전 전체를 나타내는 30000이 별도로 존재한다.
        if sido == "대전" and code.startswith("30") and "30000" not in areas:
            scopes.setdefault("30000", set()).add(code)
        # 구 코드 중 같은 시군구 번호가 현재 목록에 존재하는 경우만 연결한다.
        old_prefix = {("강원", "51"): "42", ("전북", "52"): "45"}.get((sido, code[:2]))
        if old_prefix:
            scopes.setdefault(old_prefix + code[2:], {code})
    for parent, children in parents.items():
        cities = {(areas[c][0], areas[c][1].split()[0]) for c in children}
        if len(cities) == 1 and parent not in areas:
            scopes[parent] = children
    return scopes


def search_codes(code):
    """색인에 저장된 원래 코드로 검색한다. 한 구를 고르면 같은 시의 다른 구는 제외한다."""
    if not REGIONS.is_file():
        return (code,)
    scopes = policy_scopes(load_areas())
    requested = scopes.get(code, set())
    return (code, *sorted(key for key, districts in scopes.items()
                         if key != code and requested & districts))
