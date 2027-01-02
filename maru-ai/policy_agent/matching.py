"""Spring 정책 요약의 명시된 조건만 비교한다. 자격·수급액은 확정하지 않는다."""

import re
from datetime import date

from pydantic import BaseModel, ValidationError

from app.orchestration.models import Conditions, Evidence, Policy, Property


class Notice(BaseModel):
    id: str
    title: str
    source: str
    region: str
    organization: str | None = None
    status: str
    originalUrl: str
    publishedAt: str | None = None
    updatedAt: str | None = None
    period: str | None = None
    benefit: str | None = None
    eligibility: str | None = None
    lhDisplay: dict | None = None


PROVINCES = {
    alias: names[0]
    for names in (
        ("서울", "서울특별시", "서울시"), ("부산", "부산광역시", "부산시"),
        ("인천", "인천광역시", "인천시"), ("대구", "대구광역시", "대구시"),
        ("광주", "광주광역시"), ("대전", "대전광역시", "대전시"),
        ("울산", "울산광역시", "울산시"), ("세종", "세종특별자치시", "세종시"),
        ("경기", "경기도"), ("강원", "강원특별자치도", "강원도"),
        ("충북", "충청북도"), ("충남", "충청남도"), ("전북", "전북특별자치도", "전라북도"),
        ("전남", "전라남도"), ("경북", "경상북도"), ("경남", "경상남도"),
        ("제주", "제주도", "제주특별자치도"),
        ("전남광주통합특별시", "광주특별시"),
    )
    for alias in names
}
HOUSING = re.compile("전세|월세|주거|주택|임차|임대|보증금|이사비|중개보수|중개수수료|집수리")
AGE = re.compile(r"^연령\s*:\s*(\d{1,3})\s*[~～-]\s*(\d{1,3})세")
DATE = re.compile(r"(\d{4})[.\-/]?(\d{2})[.\-/]?(\d{2})(?!\d)")
RANGE = re.compile(DATE.pattern + r"\s*~\s*" + DATE.pattern)
# 대출 한도나 지원액을 매물 금액 제한으로 오인하지 않도록 거주기준 한 줄만 사용한다.
LIMIT = re.compile(r"(보증금|월세)\s*([\d,]+)\s*만\s*원\s*(이하|미만)")


def province(region: str | None) -> str | None:
    return PROVINCES.get((region or "").strip().split(" ", 1)[0])


def region_from_address(address: object) -> str | None:
    """저장된 매물 주소의 행정구역만 전달한다. 검색 지역이나 매물명은 사용하지 않는다."""
    if not isinstance(address, str):
        return None
    parts = address.split()
    if len(parts) < 2 or parts[0] not in PROVINCES:
        return None
    area = [PROVINCES[parts[0]]]
    if re.fullmatch(r"[가-힣]{1,8}[시군구]", parts[1]):
        area.append(parts[1])
        if len(parts) >= 3 and parts[1].endswith("시") and re.fullmatch(r"[가-힣]{1,8}구", parts[2]):
            area.append(parts[2])
    elif area[0] != "세종" or not re.fullmatch(r"[가-힣]+[읍면동로길]", parts[1]):
        return None
    return " ".join(area)


def local_area(item: Notice) -> str | None:
    """온통청년의 지역 코드가 시도까지만 제공될 때 명시된 지자체를 확인한다."""
    org = (item.organization or "").split()
    if org and org[0] in PROVINCES:
        org = org[1:]
    if org and re.fullmatch(r"[가-힣]{1,5}[시군구]", org[0]) and not org[0].endswith("가구"):
        return org[0]
    title = re.sub(r"^\s*\d{4}년?\s*", "", item.title).lstrip("[(")
    match = re.match(r"([가-힣]{2,5}[시군구])(?:\s|\]|\))", title)
    if match and match[1] not in PROVINCES and not match[1].endswith(("가구", "연구", "도시", "상시")):
        return match[1]
    return None


def region_score(item: Notice, address: str) -> int:
    areas = re.split(r"\s*[,·/]\s*", item.region.strip())
    districts = address.split()[1:]
    local = local_area(item)
    if local and local not in districts:
        level = ("구",) if local.endswith("구") else ("시", "군")
        if any(d.endswith(level) for d in districts):
            return 0
    for area in areas:
        if area == "전국":
            return 1
        if not province(address) or province(area) != province(address):
            continue
        parts = area.split()[1:]
        if parts and districts[:len(parts)] != parts:
            continue
        score = 1 if len(areas) > 1 else 3 + len(parts)
        if local in districts or any(d.endswith(("시", "군")) and item.title.startswith(d[:-1]) for d in districts):
            score += 3
        return score
    return 0


def matching_complexes(item: Notice, address: str) -> Notice | None:
    """LH의 단지 주소와 이름이 있는 경우 해당 단지의 접수 일정만 비교한다."""
    locations = {}
    for block in re.split(r"\n\s*\n", item.benefit or ""):
        lines = block.strip().splitlines()
        if len(lines) > 1 and (location := region_from_address(lines[1])):
            locations[lines[0].strip()] = location.split()
    if not locations:
        return item
    home = [province(address), *address.split()[1:]]
    names = set()
    for name, location in locations.items():
        # 양쪽에서 확인할 수 있는 행정구역까지만 비교한다.
        depth = min(len(location), len(home))
        if location[:depth] == home[:depth]:
            names.add(name)
    if not names:
        return None
    blocks = re.split(r"\n\s*\n", (item.period or "").strip())
    schedules = [b for b in blocks if b and b.splitlines()[0].strip() in names]
    if schedules:
        return item.model_copy(update={"period": "\n\n".join(schedules)})
    if any(b and b.splitlines()[0].strip() in locations for b in blocks):
        return item.model_copy(update={"period": None})
    return item


def parse_date(value: str | None) -> date | None:
    match = DATE.match(value or "")
    if match:
        try:
            return date(*map(int, match.groups()))
        except ValueError:
            pass
    return None


def evidence_for(item: Notice) -> Evidence | None:
    as_of = parse_date(item.updatedAt) or parse_date(item.publishedAt)
    if not as_of:
        return None
    evidence = Evidence(url=item.originalUrl, title=item.title, as_of=as_of)
    host = evidence.url.host or ""
    if host.endswith((".go.kr", ".lh.or.kr", ".youthcenter.go.kr")) or host in {"lh.or.kr", "youthcenter.go.kr"}:
        return evidence
    return None


def application_check(item: Notice, today: date) -> tuple[int, str] | None:
    if item.status not in {"접수중", "접수예정", "상시", "공고 확인"}:
        return None
    # 한 공고의 단지별 일정이 다를 수 있다.
    periods = []
    for match in RANGE.finditer(item.period or ""):
        start, end = (parse_date(value.strip()) for value in match.group().split("~"))
        if start and end and start <= end:
            periods.append((start, end))
    if periods:
        upcoming = sorted((a, b) for a, b in periods if b >= today)
        if not upcoming:
            return None
        start, end = upcoming[0]
        return (3 if start <= today else 1), f"접수 일정 {start} ~ {end} · 대상별 마감 시각과 변경 공고를 확인하세요."
    return (2 if item.status in {"접수중", "상시"} else 0), "현재 접수 여부와 마감일을 원문에서 확인하세요."


def cost_checks(text: str, home: Property) -> tuple[int, list[str]]:
    line = re.search(r"\(거주기준\)\s*([^\n(]+)", text)
    if not line:
        return 0, []
    score, checks = 0, []
    for name, raw, op in LIMIT.findall(line[1])[:2]:
        if not re.fullmatch(r"\d{1,8}|\d{1,3}(?:,\d{3}){1,2}", raw):
            continue
        limit = int(raw.replace(",", "")) * 10000
        actual = home.deposit_won if name == "보증금" else home.monthly_rent_won
        label = f"{name} {limit:,}원 {op}"
        if actual is None:
            checks.append(f"{label} 기준을 계약 금액과 비교하세요.")
        elif actual < limit or (actual == limit and op == "이하"):
            score += 2
            checks.append(f"{label} 범위에 들어요. 계약서의 금액을 확인하세요.")
        else:
            score -= 12
            checks.append(f"{label} 기준을 벗어나요. 예외나 환산 규정을 확인하세요.")
    return score, checks


def candidate(item: Notice, home: Property, user: Conditions, today: date) -> tuple[int, Policy] | None:
    title = re.sub(r"\s+", "", item.title)
    if item.source not in {"lh", "youth"} or not HOUSING.search(title):
        return None
    if item.source == "lh":
        item = matching_complexes(item, home.region or "")
        if not item:
            return None
    score = region_score(item, home.region or "")
    schedule = application_check(item, today)
    if not score or not schedule:
        return None
    evidence = evidence_for(item)
    if not evidence:
        return None
    score += schedule[0]
    area = local_area(item) or province(home.region)
    checks = [f"{area} 관련 공고 · 시군구와 주민등록지 요건을 확인하세요.", schedule[1]]
    text = item.eligibility or ""
    if item.source == "lh":
        checks.append("별도 주택 모집 공고예요. 공급 단지와 신청 유형을 확인하세요.")
        display = item.lhDisplay or {}
        for field, label in (("targets", "지원 대상"), ("common", "공통 서류")):
            values = display.get(field)
            if isinstance(values, list):
                summary = ", ".join(v.strip() for v in values[:4] if isinstance(v, str) and v.strip())
                if summary:
                    checks.append(f"자동 추출 {label} 예시 · {summary[:90]} · 원문 대조 필요")
    else:
        both = bool(re.search("전[·ㆍ/]?월세|전세.*월세|월세.*전세", title))
        lease = None if both else "월세" if "월세" in title else "전세" if "전세" in title else None
        requested = {"MONTHLY": "월세", "JEONSE": "전세"}.get(user.lease_type)
        if lease and requested and lease != requested:
            return None
        if lease or both:
            score += 5 if lease and requested else 2
            checks.append(f"{lease or '전월세'} 관련 정책 · 계약 유형과 계약일 기준을 확인하세요.")
        if re.search("주택공급|임대주택|주거공유|사택제공", title):
            score -= 2
            checks.append("별도 주택 공급 조건과 입주 대상 단지를 확인하세요.")
        group = re.search("신혼부부|신생아|한부모|다자녀|자립준비청년|전세피해|대학생|고령자", title)
        if group:
            score -= 2
            checks.append(f"신청 대상 확인 필요 · {group[0]} 관련 요건과 증빙 서류를 확인하세요.")
        age = AGE.match(text.strip())
        if age:
            low, high = map(int, age.groups())
            if user.age_years is not None:
                if not low <= user.age_years <= high:
                    return None
                score += 1
            checks.append(f"만 {low}~{high}세 · 공고의 나이 산정 기준일을 확인하세요.")
        points, costs = cost_checks(text, home)
        score += points
        checks.extend(costs)
        if "무주택" in text:
            if user.homeless == "no":
                score -= 10
                checks.append("입력한 주택 보유 상태와 무주택 요건이 다를 수 있어요. 예외를 확인하세요.")
            else:
                checks.append("무주택 요건이 본인과 세대원 중 누구에게 적용되는지 확인하세요.")
    if "소득" in text:
        checks.append("가구원 수와 소득 산정 기간, 세전·세후 기준을 원문과 대조하세요.")
    checks.append("기존 지원과 중복 수급할 수 있는지 확인하세요.")
    sources = [evidence]
    # 일부 기관은 홈페이지 주소만 제공한다. Spring과 같은 온통청년 상세 링크를 덧붙인다.
    if item.source == "youth" and re.fullmatch(r"youth-\d{20}", item.id):
        detail = "https://www.youthcenter.go.kr/youngPlcyUnif/youngPlcyUnifDtl?plcyNo=" + item.id[6:]
        if str(evidence.url) != detail:
            sources.append(Evidence(url=detail, title=item.title, as_of=evidence.as_of))
    benefits = explicit_cash_benefit(item)
    if benefits:
        checks.insert(0, "공고 지원 내용 · " + item.benefit.strip()[:100])
    return score, Policy(id=item.id, title=item.title, eligibility="needs_check",
                         evidence=sources, checks=checks[:10], **benefits)


def explicit_cash_benefit(notice):
    """지원 내용 전체가 단일 직접 지급 조건일 때만 공고의 시뮬레이션 상한을 전달한다."""
    title = re.sub(r"\s+", "", notice.title)
    if notice.source != "youth" or re.search(r"대출|이자|융자|보증금", title):
        return {}
    text = re.sub(r"\s+", "", notice.benefit or "").rstrip(".")
    value = r"(?P<amount>[1-9][0-9]{0,3})만원"
    months = r"(?P<months>[1-9][0-9]{0,2})개월"
    if "월세" in title or "임차료" in title:
        # 범위·예외·복수 대상이 뒤따르는 문장은 전체 일치에 실패하므로 계산에 쓰지 않는다.
        templates = (
            rf"월최대{value}범위내실임차료지원\(최대{months}\)",
            rf"실제납부하는임대료를월최대{value}까지최장{months}간지원",
            rf"실제납부하는월임대료최대{value},{months}\(회\)지원",
            rf"실제납부하는월세최대{value}까지지원\(※?생애1회,최대{months}\)",
        )
        for template in templates:
            match = re.fullmatch(template, text)
            if match and int(match["months"]) <= 120:
                return {"monthly_support_won": int(match["amount"]) * 10000,
                        "support_months": int(match["months"]), "one_time_support_won": 0}
    if "이사비" in title:
        match = re.fullmatch(rf"이사비{value}(?:1회|일시)지급", text)
        if match:
            return {"monthly_support_won": 0, "one_time_support_won": int(match["amount"]) * 10000}
    return {}


def excludes_benefit(notice, topics):
    # 자격 설명에 언급된 대출과 정책이 제공하는 대출을 구분한다.
    aliases = {"대출": ("대출", "융자"), "융자": ("대출", "융자"),
               "이사비": ("이사비", "이사비용"), "중개보수": ("중개보수", "중개수수료", "복비")}
    for topic in topics:
        key = re.sub(r"\s+", "", topic)
        if not key:
            continue
        terms = "|".join(map(re.escape, aliases.get(key, (key,))))
        for field in (notice.title, notice.benefit or ""):
            compact = re.sub(r"\s+", "", field)
            incidental = rf"(?:{terms})(?:의|을|를|은|는)?(?:이용|이용여부|여부|유무|신청여부|보유여부)?(?:와|과|에|에관계)?(?:무관|관계없|상관없|없이|제외|미제공|아님)"
            if re.search(terms, re.sub(incidental, "", compact)):
                return True
    return False


def offers_topic(notice: Notice, topic: str) -> bool:
    keyword = re.sub(r"\s+", "", topic)
    fields = [re.sub(r"\s+", "", field) for field in (notice.title, notice.benefit or "")]
    if keyword in {"월세", "월세지원", "임차료", "임차료지원"}:
        # 임대주택의 월세 조건 언급과 임차료 자체를 지원하는 혜택을 구분한다.
        return any(re.search(r"(?:월세|임차료|임대료)(?:비용|금|액)?(?:를|을)?(?:일부|한시|특별|직접)?(?:지원|보조|지급)", field)
                   for field in fields) or bool(explicit_cash_benefit(notice).get("monthly_support_won"))
    return bool(keyword) and any(keyword in field for field in fields)


def recommend(items: list, home: Property, user: Conditions, *, limit: int = 5, topic: str | None = None,
              topic_required: bool = False, excluded_topics=()) -> list[Policy]:
    if not province(home.region):
        return []
    today = date.today()
    ranked = []
    for raw in items:
        try:
            notice = Notice.model_validate(raw)
            result = candidate(notice, home, user, today)
        except ValidationError:
            continue  # 원문 URL·날짜 등 필수 근거가 불완전한 행은 제외한다.
        if result:
            if excludes_benefit(notice, excluded_topics):
                continue
            matches = bool(topic) and offers_topic(notice, topic)
            if topic_required and not matches:
                continue
            score, policy = result
            ranked.append((matches, score, policy))
    ranked.sort(key=lambda row: (not row[0], -row[1], -row[2].evidence[0].as_of.toordinal(), row[2].id))
    unique = {}
    seen = set()
    for _, _, policy in ranked:
        key = (re.sub(r"\s+", "", policy.title), str(policy.evidence[0].url))
        if key not in seen and policy.id not in unique:
            unique[policy.id] = policy
            seen.add(key)
    return list(unique.values())[:limit]
