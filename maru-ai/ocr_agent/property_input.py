"""확정된 계약 전 서류의 관찰 문구와 표의 허용 항목을 moaon-io-1 근거로 변환한다."""
import re
from collections import Counter
from dataclasses import dataclass
from datetime import date
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field

REGISTER = "REAL_ESTATE_REGISTER"
BUILDING = "BUILDING_REGISTER"
ITEMS = {"registry": REGISTER, "building": BUILDING}
NAMES = {REGISTER: "등기부등본", BUILDING: "건축물대장"}
_MAXIMUM = re.compile(r"채권최고액(?::?금?(?:[1-9][0-9]{0,2}(?:,[0-9]{3}){1,3}|[1-9][0-9]{3,11})원)?")
# 상세 근거가 없는 기존 저장본도 문구별 검토를 지원한다.
_TOPICS = {
    "REGISTRY_001": ("근저당권설정", "채권최고액"),
    "REGISTRY_002": ("압류",),
    "REGISTRY_003": ("가압류",),
    "REGISTRY_004": ("강제경매개시결정", "임의경매개시결정"),
    "REGISTRY_005": ("소유권이전", "소유권보존", "신탁등기"),
    "REGISTRY_006": ("설정등기말소", "등기말소", "말소등기"),
    # 지정·위반 문구는 함께 검토한다. 시정·해제 문구가 같은 사건의 것인지는 알 수 없다.
    "BUILDING_001": ("위반건축물", "위반건축물지정", "무단증축", "무단대수선", "무단용도변경"),
    "BUILDING_002": ("제1종근린생활시설", "제2종근린생활시설", "근린생활시설", "단독주택", "공동주택",
                     "다가구주택", "다세대주택", "다중주택", "연립주택", "아파트", "오피스텔", "업무시설", "숙박시설"),
    "BUILDING_004": ("위반건축물표시해제", "위반건축물해제", "시정완료"),
}
_TOPIC = {word: key for key, words in _TOPICS.items() for word in words}
# 제목만 있거나 학습 범위에 없는 권리는 자동 판정하지 않는다.
_OTHER = {REGISTER: {"가처분", "전세권설정", "임차권등기"},
          BUILDING: {"주용도", "건축면적", "전유부분", "건축물현황", "사용승인일"}}
CONTEXT = {
    "REGISTRY_001": "근저당 관련 문구만 확인됐다. 을구 전체와 말소 여부, 선순위 및 실제 채무는 미확인이다.",
    "REGISTRY_002": "압류 문구만 확인됐다. 대상 지분과 후속 해제 여부는 미확인이다.",
    "REGISTRY_003": "가압류 문구만 확인됐다. 대상과 취소·말소 연결은 미확인이다.",
    "REGISTRY_004": "경매 문구만 확인됐다. 사건 대상과 현재 진행 여부는 미확인이다.",
    "REGISTRY_005": "등기 문구만 확인됐다. 현재 권리자와 임대인 비교 및 계약 권한은 미확인이다.",
    "REGISTRY_006": "말소 문구만 확인됐다. 대상 순위번호와 말소 범위, 후속 등기는 미확인이다.",
    "BUILDING_001": "위반 관련 문구만 확인됐다. 현재 표시와 해당 호실에 미친 영향은 미확인이다.",
    "BUILDING_002": "용도 문구만 확인됐다. 해당 호실의 용도와 실제 사용 및 계약 목적은 미확인이다.",
    "BUILDING_004": "시정 또는 해제 문구만 확인됐다. 해당 사건과 일자, 후속 지정 여부는 미확인이다.",
}


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, frozen=True, hide_input_in_errors=True)


Rank = Annotated[int, Field(ge=1, le=9999)]
Day = Annotated[str, Field(pattern=r"^(19|20)[0-9]{2}-[0-9]{2}-[0-9]{2}$")]


class RegistryDetail(_Strict):
    section: Literal["A", "B"]
    rank: Rank
    date: Day
    maximumWon: int | None = Field(default=None, ge=1000, le=999_999_999_999)
    targetRank: Rank | None = None

    def check(self, word: str):
        date.fromisoformat(self.date)
        if self.section == "A":
            valid = word in {"압류", "가압류", "소유권이전", "소유권보존", "강제경매개시결정", "임의경매개시결정"}
            valid = valid and self.maximumWon is None and self.targetRank is None
        elif word == "설정등기말소":
            valid = self.maximumWon is None and self.targetRank is not None and self.targetRank < self.rank
        else:
            valid = word == "근저당권설정" and self.targetRank is None
        if not valid:
            raise ValueError("INVALID_REGISTRY_DETAIL")


class BuildingDetail(_Strict):
    event: Literal["MAIN_USE", "MARK", "DESIGNATE", "RELEASE"]
    date: Day | None = None

    def check(self, word: str, page: int):
        if self.date:
            date.fromisoformat(self.date)
        allowed = {"MAIN_USE": _TOPICS["BUILDING_002"], "MARK": ("위반건축물",),
                   "DESIGNATE": ("위반건축물지정",), "RELEASE": ("위반건축물해제", "위반건축물표시해제")}
        if (word not in allowed[self.event] or (self.event == "MARK" and page != 1)
                or bool(self.date) != (self.event in {"DESIGNATE", "RELEASE"})):
            raise ValueError("INVALID_BUILDING_DETAIL")


class Location(_Strict):
    page: int = Field(ge=1, le=10)
    line: int = Field(ge=1, le=80000)


class Observation(Location):
    text: str = Field(min_length=1, max_length=40, repr=False)
    detail: RegistryDetail | BuildingDetail | None = None

    def topic(self, doc: str) -> str | None:
        if isinstance(self.detail, RegistryDetail):
            self.detail.check(self.text)
        elif isinstance(self.detail, BuildingDetail):
            self.detail.check(self.text, self.page)
        if self.text in _OTHER[doc]:
            return None
        word = "채권최고액" if _MAXIMUM.fullmatch(self.text) else self.text
        rule = _TOPIC.get(word)
        if not rule or not rule.startswith("REGISTRY_" if doc == REGISTER else "BUILDING_"):
            raise ValueError("INVALID_OBSERVATION")
        return rule


class Mention(Location):
    type: Literal["mention"]
    text: str = Field(min_length=1, max_length=40, repr=False)
    ref: str


class Entry(Location, RegistryDetail):
    type: Literal["entry"]
    kind: str
    cancellationCandidate: Rank | None = None
    ref: str


class BuildingEvent(Location):
    type: Literal["building"]
    kind: Literal["MARK", "DESIGNATE", "RELEASE"]
    date: Day | None = None
    ref: str


Evidence = Annotated[Mention | Entry | BuildingEvent, Field(discriminator="type")]

_STRUCTURED = {
    "REGISTRY_001": "을구에 근저당권 설정이 기재됐다. 말소·변경과 선순위 및 실제 채무는 별도 대조가 필요하다.",
    "REGISTRY_002": "갑구에 압류 등기가 기재됐다. 대상 지분과 후속 해제 여부를 대조해야 한다.",
    "REGISTRY_003": "갑구에 가압류 등기가 기재됐다. 대상 권리와 취소·말소 여부를 대조해야 한다.",
    "REGISTRY_004": "갑구에 경매개시결정이 기재됐다. 대상과 취하·취소 및 현재 진행 여부를 대조해야 한다.",
    "REGISTRY_005": "갑구에 소유권 등기가 기재됐다. 현재 권리자와 임대인의 일치 및 위임은 미확인이다.",
    "REGISTRY_006": "을구 설정과 말소 기재의 대상 순위번호가 대응한다. 말소 범위와 변경·재설정은 별도 확인이 필요하다.",
    "BUILDING_001": "변동사항에 위반 지정 기록이 있다. 최신 표시와 해당 호실의 조치 범위는 추가 확인이 필요하다.",
    "BUILDING_004": "변동사항에 해제 기록이 있다. 동일 위반의 시정인지와 후속 지정 여부는 추가 확인이 필요하다.",
}


def linked(prior, cancel, before, after):
    return (prior.section == cancel.section == "B" and prior.rank == cancel.targetRank
            and prior.date <= cancel.date and before < after)


def evidence_context(doc, evidence, *, main_use=False):
    """클라이언트와 서버가 같은 규칙으로 허용 주제·보충 문구를 재구성한다."""
    topics, events, entries = set(), set(), []
    for i, e in enumerate(evidence, 1):
        if e.ref != f"E{i}":
            raise ValueError("INVALID_REFERENCE")
        if isinstance(e, Mention):
            word = e.text
        elif isinstance(e, Entry):
            word = "설정등기말소" if e.kind == "CANCEL" else e.kind
            if e.kind == "설정등기말소":
                raise ValueError("INVALID_KIND")
            e.check(word)
            entries.append(e)
        else:
            word = {"MARK": "위반건축물", "DESIGNATE": "위반건축물지정", "RELEASE": "위반건축물표시해제"}[e.kind]
            BuildingDetail(event=e.kind, date=e.date).check(word, e.page)
            events.add(e.kind)
        topics.add(Observation(page=e.page, line=e.line, text=word).topic(doc))
    if len({(e.section, e.rank) for e in entries}) != len(entries):
        raise ValueError("AMBIGUOUS_RANK")
    if any(e.kind == "CANCEL" or e.cancellationCandidate is not None for e in entries):
        if (len(evidence) != 2 or len(entries) != 2 or entries[0].kind != "근저당권설정"
                or entries[1].kind != "CANCEL" or entries[1].cancellationCandidate is not None
                or entries[0].cancellationCandidate != entries[1].rank or not linked(*entries, (entries[0].page, entries[0].line),
                                                                 (entries[1].page, entries[1].line))):
            raise ValueError("INVALID_LINK")
        return "REGISTRY_006", _STRUCTURED["REGISTRY_006"]
    if "RELEASE" in events and topics <= {"BUILDING_001", "BUILDING_004"}:
        return "BUILDING_004", _STRUCTURED["BUILDING_004"]
    if len(topics) != 1 or None in topics:
        raise ValueError("INVALID_TOPIC")
    topic = topics.pop()
    if "MARK" in events:
        return topic, "첫째 면에 위반건축물 표시가 있다. 해당 호실의 위반 대상과 조치 범위를 확인해야 한다."
    if topic == "BUILDING_002" and main_use:
        return topic, f"대장의 주용도는 {evidence[0].text}이다. 해당 호실의 용도와 실제 사용 및 계약 목적은 미확인이다."
    return topic, (_STRUCTURED if entries or events else CONTEXT)[topic]


def model_group(doc, group):
    evidence = []
    for i, obs in enumerate(group, 1):
        loc = dict(page=obs.page, line=obs.line, ref=f"E{i}")
        d = obs.detail
        if isinstance(d, RegistryDetail):
            kind = "CANCEL" if d.targetRank else obs.text
            extra = {}
            if (i == 1 and len(group) == 2 and isinstance(group[1].detail, RegistryDetail)
                    and group[1].detail.targetRank):
                extra["cancellationCandidate"] = group[1].detail.rank
            evidence.append(Entry(type="entry", kind=kind, **d.model_dump(exclude_none=True), **loc, **extra))
        elif isinstance(d, BuildingDetail) and d.event != "MAIN_USE":
            evidence.append(BuildingEvent(type="building", kind=d.event, date=d.date, **loc))
        else:
            evidence.append(Mention(type="mention", text=obs.text, **loc))
    main = isinstance(group[0].detail, BuildingDetail) and group[0].detail.event == "MAIN_USE"
    _, context = evidence_context(doc, evidence, main_use=main)
    return {"evidence": [e.model_dump(exclude_none=True) for e in evidence], "supplemental_facts": context}


@dataclass(frozen=True, repr=False)
class PropertyConversion:
    as_of: date
    document_type: Literal["REAL_ESTATE_REGISTER", "BUILDING_REGISTER"]
    groups: tuple[tuple[Observation, ...], ...]
    manual: tuple[Observation, ...] = ()

    def model_inputs(self) -> list[dict]:
        return [{
            "version": "moaon-io-1", "criteria_version": "1.0.0-draft", "stage": "PRE_CONTRACT",
            "document_type": self.document_type, "as_of": self.as_of.isoformat(), "lease": None,
            **model_group(self.document_type, group),
        } for group in self.groups]


def group_observations(doc: str, raw, as_of: date) -> PropertyConversion:
    if not isinstance(raw, list) or len(raw) > 500:
        raise ValueError("INVALID_OBSERVATIONS")
    entries = [Observation.model_validate(item) for item in raw]
    for obs in entries:
        obs.topic(doc)
    # 동일 위치에 같은 문구가 두 번 나오면 상세 근거가 있는 관찰을 우선한다.
    unique = {}
    for obs in entries:
        if obs.detail and obs.detail.date and obs.detail.date > as_of.isoformat():
            obs = obs.model_copy(update={"detail": None})
        key = (obs.page, obs.line, obs.text)
        if key not in unique or obs.detail:
            unique[key] = obs
    rows = sorted(unique.values(), key=lambda o: (o.page, o.line))
    ranks = Counter((o.detail.section, o.detail.rank) for o in entries if isinstance(o.detail, RegistryDetail))
    targets = Counter(o.detail.targetRank for o in entries if isinstance(o.detail, RegistryDetail))
    groups, buckets, manual = [], {}, {}
    linked_rows = set()
    for cancel in rows:
        d = cancel.detail
        if not isinstance(d, RegistryDetail) or not d.targetRank:
            continue
        if ranks["B", d.rank] != 1 or ranks["B", d.targetRank] != 1 or targets[d.targetRank] != 1:
            continue
        for prior in rows:
            if (prior.text == "근저당권설정" and isinstance(prior.detail, RegistryDetail)
                    and linked(prior.detail, d, (prior.page, prior.line), (cancel.page, cancel.line))):
                groups.append((prior, cancel))
                linked_rows.update((prior, cancel))

    # 한 문서에 같은 금액이 여러 번 있으면 각 위치를 보존한다.
    amounts = Counter((o.page, o.detail.maximumWon) for o in rows
                      if isinstance(o.detail, RegistryDetail) and ranks[o.detail.section, o.detail.rank] == 1)

    def amount(o):
        if not _MAXIMUM.fullmatch(o.text) or not o.text.endswith("원"):
            return None
        return int(re.sub("[^0-9]", "", o.text))

    prices = Counter((o.page, amount(o)) for o in rows if amount(o))
    for obs in rows:
        if obs in linked_rows:
            continue
        d = obs.detail
        if isinstance(d, RegistryDetail) and (d.targetRank or ranks[d.section, d.rank] != 1):
            obs = obs.model_copy(update={"detail": None})
        price = (obs.page, amount(obs))
        if prices[price] == amounts[price] == 1:
            continue
        topic = obs.topic(doc)
        if topic is None:
            if doc == REGISTER:
                manual.setdefault(obs.text, obs)
            continue
        bucket = buckets.setdefault(topic, {})
        key = obs.text if topic == "BUILDING_002" else obs
        if key not in bucket or obs.detail:
            bucket[key] = obs

    # 연결된 사건이라고 단정하지 않고 같은 문서의 날짜·표시를 한 요청에서 검토한다.
    history = list(buckets.get("BUILDING_004", {}).values())
    related = list(buckets.get("BUILDING_001", {}).values())
    if (any(isinstance(o.detail, BuildingDetail) and o.detail.event == "RELEASE" for o in history)
            and len(history) + len(related) <= 12):
        buckets.pop("BUILDING_001", None)
        buckets["BUILDING_004"] = {o: o for o in related + history}
    for bucket in buckets.values():
        items = sorted(bucket.values(), key=lambda o: o.detail is None)
        for i in range(0, len(items), 12):
            groups.append(tuple(items[i:i+12]))
    return PropertyConversion(as_of, doc, tuple(groups), tuple(manual.values()))
