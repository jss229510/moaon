"""프로젝트 온보딩에서 사용하는 지역 목록으로 광역 지역을 제한한다."""
import json
from pathlib import Path


# frontend/src/data/regions.js의 REGIONS 스냅샷이다. 변경 시 함께 갱신한다.
_catalog = json.loads(Path(__file__).with_name("broad_regions.json").read_text(encoding="utf-8"))
_by_alias = {alias: entry for entry in _catalog for alias in [entry["sido"], *entry["short"]]}


def normalize_broad_region(value):
    """시도·시군구만 정확히 일치시킨다. 상세 주소를 잘라 추측하지 않는다."""
    if isinstance(value, str):
        parts = value.strip().split(maxsplit=1)
        sido = parts[0] if parts else ""
        sigungu = parts[1].strip() if len(parts) == 2 else ""
    elif isinstance(value, dict):
        sido, sigungu = value.get("sido"), value.get("sigungu", "")
        if not isinstance(sido, str) or not isinstance(sigungu, str):
            return None
        sido, sigungu = sido.strip(), sigungu.strip()
    else:
        return None
    entry = _by_alias.get(sido)
    if entry is None or (sigungu and sigungu not in entry["sigungu"]):
        return None
    return {"sido": entry["sido"], "sigungu": sigungu}
