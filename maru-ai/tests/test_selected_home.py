"""지역 대조 및 이사 여정 선택 매물 연결. 실제 계정이나 서버를 사용하지 않는다."""
import asyncio
import json
from types import SimpleNamespace

import httpx
import pytest

from policy_agent import matching, selected_home as sh, unified_policy_search as u


AREAS = {"44150": ("충남", "공주시"), "44790": ("충남", "청양군"),
         "41820": ("경기", "가평군"), "28237": ("인천", "부평구"),
         "41117": ("경기", "수원시 영통구")}
KEY = "youth-20261123005400214878"
ROW = dict(source="youth", id=KEY, title="청년 월세 지원", region="충남", status="상시",
           eligibility="연령: 19~39세\n(거주기준) 보증금 1,000만원 이하 월세 60만원 이하",
           originalUrl="https://www.youthcenter.go.kr/", updatedAt="2026-11-23")


@pytest.mark.parametrize("address,code,expected", [
    ("충청남도 공주시", "44790", False), ("충남 청양군", "44790", True),
    ("경기도 가평군", "41820", True), ("경기 수원시", "41117", True),
    ("경기 수원시 권선구", "41117", False), ("경기 수원시 영통구", "41117", True),
    ("충청남도", "44150", True), ("미상 공주시", "44150", False),
])
def test_match_district(address, code, expected):
    result, _ = sh.district_rows([ROW], [address], AREAS, {KEY: [code]})
    assert bool(result) == expected
    assert ROW["region"] == "충남"


def test_unknown_code_does_not_expand_to_whole_province():
    lh = dict(id="lh-1", source="lh")
    result, count = sh.district_rows([ROW, lh], ["충남 공주시"], AREAS, {})
    assert result == [lh] and count == 1


@pytest.mark.parametrize("address,policy_code,matched", [
    ("충남 천안시", "44130", True),
    ("충남 천안시 동남구", "44130", True),
    ("충청남도 천안시 서북구", "44131", False),
    ("충남 공주시", "44130", False),
    ("경기 화성시 동탄구", "41590", True),
    ("경기 화성시 동탄구", "41591", False),
    ("경기 수원시 영통구", "41590", False),
    ("대전 유성구", "30000", True),
    ("대전 중구", "30200", False),
    ("서울 중구", "30000", False),
    ("강원 삼척시", "42230", True),
    ("강원 원주시", "42230", False),
])
def test_city_and_district_scope(address, policy_code, matched):
    areas = {**AREAS, "44131": ("충남", "천안시 동남구"), "44133": ("충남", "천안시 서북구"),
             "41591": ("경기", "화성시 만세구"), "41597": ("경기", "화성시 동탄구"),
             "30140": ("대전", "중구"), "30200": ("대전", "유성구"), "11140": ("서울", "중구"),
             "51130": ("강원", "원주시"), "51230": ("강원", "삼척시")}
    rows, unknown = sh.district_rows([ROW], [address], areas, {KEY: [policy_code]})
    assert bool(rows) is matched
    assert unknown == 0


def test_multiple_districts_preserve_both_targets_without_duplicate_rows():
    areas = {"44131": ("충남", "천안시 동남구"), "44133": ("충남", "천안시 서북구")}
    targets = ["충남 천안시 동남구", "충남 천안시 서북구"]
    rows, count = sh.district_rows([ROW], targets, areas, {KEY: ["44130", "44131"]})
    assert rows == [dict(ROW, region=", ".join(targets))] and count == 0


def test_unverified_codes_are_not_guessed_from_province_or_prefix():
    areas = {"28125": ("인천", "제물포구"), "51720": ("강원", "홍천군"), **AREAS}
    missing = {KEY: ["28110", "42250", "44159"]}
    assert sh.district_rows([ROW], ["인천 제물포구", "강원 홍천군", "충남 공주시"], areas, missing) == ([], 1)


def test_backup_requires_same_id_title_and_revision_and_respects_primary(monkeypatch, tmp_path):
    backup = tmp_path / "housing_policies.json"
    raw = dict(plcyNo=KEY[6:], plcyNm=ROW["title"], lastMdfcnDt=ROW["updatedAt"], zipCd="44130, 44130")
    backup.write_text(json.dumps([raw]), encoding="utf-8")
    monkeypatch.setattr(sh.youth_chunker, "SOURCE", backup)
    assert sh.supplement_codes([ROW], {}) == {KEY: ("44130",)}
    for change in (dict(id="youth-1"), dict(title="다른 사업"), dict(updatedAt="2025-01-01")):
        assert sh.supplement_codes([dict(ROW, **change)], {}) == {}
    assert sh.supplement_codes([ROW], {KEY: ("44150",)}) == {KEY: ("44150",)}
    backup.write_text("[", encoding="utf-8")
    assert sh.supplement_codes([ROW], {}) == {}
    backup.unlink()
    assert sh.supplement_codes([ROW], {}) == {}


def journey(address="인천광역시 부평구 갈산동 123", selected="chosen", lease="월세"):
    homes = [dict(id="other", address="경기도 가평군 가평읍"),
             dict(id="chosen", title="비공개 매물명", address=address, lease=lease, deposit=1000, rent=61,
                  sourceKind="RENTAL_TRANSACTION")]
    return dict(area=dict(city="경기", name="가평군"),
                regions={"경기 가평군": dict(selectedId=selected, homes=homes)})


def test_address_and_units():
    home, lease = sh.selected(journey())
    assert home.region == "인천 부평구" and lease == "MONTHLY"
    assert home.deposit_won == 10000000 and home.monthly_rent_won == 610000
    assert "갈산동" not in str(home)
    assert sh.selected(journey(lease=None))[1] is None
    assert matching.region_from_address("전남광주통합특별시 나주시 토계동") == "전남광주통합특별시 나주시"


@pytest.mark.parametrize("data,field", [(None, "selected_property"),
                                       (journey(selected="deleted"), "selected_property"),
                                       (journey(address="주소 없음"), "selected_property_region")])
def test_missing_home_does_not_use_profile(data, field):
    def handle(req):
        assert req.url.path.startswith("/api/my/state/")
        return httpx.Response(200, content=json.dumps(data if req.url.path.endswith("journey") else {}))
    rows, _, _, _, info = asyncio.run(sh.load("http://localhost:8080", "token", use_home=True,
                                             transport=httpx.MockTransport(handle)))
    assert not rows and info["missing"] == field


def test_home_end_to_end(monkeypatch):
    def handle(req):
        if req.url.path == "/api/housing-policies/library":
            assert "authorization" not in req.headers
            return httpx.Response(200, json={"items": [ROW, dict(ROW, id="youth-20261030005400214649")]})
        assert req.headers["authorization"] == "Bearer fake-token"
        if req.url.path == "/api/my/state/conditions":
            return httpx.Response(200, json={"targetRegions": ["경기 가평군"], "dealType": "전세"})
        assert req.url.path == "/api/my/state/journey"
        return httpx.Response(200, json=journey())

    original = sh.load
    monkeypatch.setattr(sh, "catalog", lambda: (AREAS, {KEY: ["28237"], "youth-20261030005400214649": ["41820"]}))
    monkeypatch.setattr(sh, "load", lambda *a, **kw: original(*a, **kw, transport=httpx.MockTransport(handle)))
    monkeypatch.setattr(u, "getpass", lambda _: "fake-token")
    result, user = asyncio.run(u.saved(SimpleNamespace(spring_origin="http://localhost:8080", home=True, limit=1)))
    data = u.unified(result, u.profile_router.Facts())
    assert user.lease_type == "MONTHLY" and data["basis"]["region"] == "인천 부평구"
    p, = [row["policy"] for row in data["items"]]
    assert p["id"] == KEY and any("벗어나요" in c for c in p["checks"])
    for text in ("fake-token", "갈산동", "비공개 매물명"):
        assert text not in json.dumps(data, ensure_ascii=False)


def test_profile_filter_before_limit(monkeypatch):
    def handle(req):
        if req.url.path == "/api/my/state/conditions":
            return httpx.Response(200, json={"targetRegions": ["충남 공주시"]})
        assert req.url.path == "/api/housing-policies/library"
        return httpx.Response(200, json={"items": [ROW, dict(ROW, id="youth-2", title="청년 월세 지원 공고")]})
    monkeypatch.setattr(sh, "catalog", lambda: (AREAS, {KEY: ["44790"], "youth-2": ["44150"]}))
    rows, user, targets, home, _ = asyncio.run(sh.load("http://localhost:8080", "token",
                                                       transport=httpx.MockTransport(handle)))
    assert home is None
    result = u.recommend(rows, user, targets, limit=1)
    assert result["data"]["policies"][0]["id"] == "youth-2"
