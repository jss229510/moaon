"""19-1. 청년 계층의 두 신청 경로를 구분한다. 금액·기간은 원문에서만 읽는다."""
from dataclasses import dataclass
import json
import re

from policy_agent import dual_retriever as dual
from policy_agent import pdf_index, pdf_retriever
from policy_agent.policy_evidence import COMMON

BODY = "본문"
EXTRA = "공급대상자별 추가 제출서류"
GROUPS = {"youth": "청년", "early-career": "사회초년생"}
CASES = {"employed": "소득이 있는 업무 종사자", "jobseeker": "퇴직 후 구직급여 수급자",
         "artist": "예술인"}


@dataclass(frozen=True)
class Topic:
    label: str
    pattern: str
    scope: str = "조건"

    @property
    def section(self):
        return {"조건": BODY, "주석": BODY, "공통": "공통 제출서류"}.get(self.scope, EXTRA)

    @property
    def kind(self):
        return "eligibility" if self.section == BODY else "documents"


AGE = Topic("청년 · 연령", r"[①➀]\s*-\s*㉮\s*\(청년\)\s*\d+\s*세.{1,110}?(?=\s*[①➀]\s*-\s*㉯)")
CAREER = Topic("사회초년생 · 종사 기간과 세 가지 유형 중 하나",
               r"[①➀]\s*-\s*㉯\s*\(사회초년생\)[^②]{1,130}?중\s*하나[^②]{1,120}?기간[^②]{1,280}?예술인(?=\s*②)")
PERIOD = Topic("사회초년생 · 기간 합산과 제외",
               r"[①➀]\s*-\s*㉯의\s*‘소득이\s*있는\s*업무에\s*종사한\s*기간’[^※]{1,260}?합산함[^※]{1,320}?기간은\s*제외", "주석")
SHARED = (
    Topic("무주택과 신청 경로", r"입주자모집공고일.{0,35}?현재,\s*무주택자로서.{1,65}?본인이\s*청년.{1,120}?사회초년생.{1,70}?모두\s*갖춘\s*자"),
    Topic("혼인", r"②\s*혼인\s*중이\s*아닐\s*것"),
    Topic("소득 · 세대원 예외와 가구원 수", r"③\s*해당\s*세대[^④]{1,140}?월평균소득[^④]{1,170}?가구원[^④]{1,150}?이하일\s*것"),
    Topic("자산 · 자동차", r"④\s*해당\s*세대[^⑤]{1,110}?자산가액[^⑤]{1,80}?자동차가액[^⑤]{1,60}?이하(?=\s*⑤)"),
    Topic("청약저축", r"⑤\s*본인.{1,50}?주택청약종합저축.{1,65}?증명할\s*수\s*있을\s*것"),
)
# 동의서의 대학생 전용 서명 예외를 가져오지 않는 17단계 공통 규칙.
BASE_DOCS = tuple(Topic(t.label, t.pattern, "공통") for t in COMMON)
HEADINGS = {
    "youth": r"청년\s*\(\s*\d+\s*세\s*이상[^)]{1,25}이하\)",
    "employed": r"\[소득이\s*있는\s*업무\s*종사자\]",
    "jobseeker": (r"\[퇴직한[^]]{1,70}?구직급여\s*수급자\]"
                  r"(?=[^\[]{1,95}?고용보험\s*수급자격증\s*또는\s*수급자격\s*인정명세서)"),
    "artist": r"\[예술인\](?=[^\[]{1,100}?예술활동증명서)",
}
# 다음 행의 서류를 빌려오지 않는다. 이력 범위 및 타 공적연금 예외도 유지한다.
PAPERS = (r"(?:(?!사회초년생)[^\[]){1,200}?국민연금\s*가입증명서"
          r"(?:(?!사회초년생)[^\[]){1,325}?건강보험자격득실확인서"
          r"[^\[]{1,75}?전체\s*내역\s*으로\s*발급\)?")
CONDITIONAL = (
    Topic("소득 근거지로 신청 시", r"거주지가\s*아닌\s*소득\s*근거지로.{1,320}?직장소재지.{1,120}?추가제출", "해당자"),
    Topic("국민연금 가입 내역상 예외 시", r"공고일\s*현재\s*소득활동중이나.{1,155}?사업자등록증명.{1,95}?사업소득지급명세서\s*등", "해당자"),
    Topic("청약저축 미가입 시", r"공고일\s*현재\s*주택청약종합저축.{1,50}?미가입자는.{1,90}?통장\s*사본\s*제출", "해당자"),
)
EXCLUDED = Topic("종사 기간 제외 증빙이 필요한 경우",
                 r"소득있는\s*업무\s*종사기간이.{1,170}?졸업\s*증명서.{1,210}?병적증명서\s*\(복무완료인\s*경우\)", "해당자")


def plan(group, case=None):
    if group not in GROUPS or (case is not None and (group != "early-career" or case not in CASES)):
        raise ValueError("세부 유형은 사회초년생만 선택할 수 있습니다.")
    youth = group == "youth"
    keys = ["youth"] if youth else ([case] if case else list(CASES))
    docs = [Topic("청년 전용 서류" if youth else f"{CASES[k]} 해당 시", HEADINGS[k] + PAPERS, "대상별")
            for k in keys]
    specific = [AGE] if youth else [CAREER, PERIOD]
    return [*specific, *SHARED, *BASE_DOCS, *docs, *CONDITIONAL, *([] if youth else [EXCLUDED])]


def spans(pan, chunks):
    """한 파일의 같은 쪽, 같은 구간에서 겹친 문자가 모두 일치할 때만 잇는다."""
    def key(c):
        return c["file_name"], c["page"], c["section"]

    merged = []
    for c in sorted(chunks, key=lambda x: (*key(x), x["start"])):
        if c["pan_id"] != pan or c["end"] - c["start"] != len(c["quote"]):
            raise ValueError("원문 공고 번호 또는 위치 불일치")
        if not merged or key(merged[-1]) != key(c) or c["start"] >= merged[-1]["end"]:
            merged.append(dict(c))
            continue
        prev = merged[-1]
        offset = c["start"] - prev["start"]
        overlap = min(prev["end"], c["end"]) - c["start"]
        if prev["quote"][offset:offset + overlap] != c["quote"][:overlap]:
            raise ValueError("같은 위치의 원문이 서로 다릅니다.")
        prev["quote"] += c["quote"][overlap:]
        prev["end"] = max(prev["end"], c["end"])
    return merged


YOUTH = r"청\s*년\s*계\s*층"
BODY_TITLE = rf"(?m)^[ \t]*\d+\s*-\s*\d+\.\s*{YOUTH}\s*■\s*공급대상자"
TABLE_TITLE = rf"{YOUTH}\s*(?=청년\s*\(|사회초년생)"


def scoped(pan, chunks):
    """공고의 실제 소제목으로 범위를 제한하고 다음 계층에서 끊는다."""
    rows = spans(pan, chunks)
    previous = {(c["file_name"], c["page"] + 1) for c in rows
                if c["section"] == EXTRA and re.search(TABLE_TITLE, c["quote"])}
    for c in rows:
        raw = c["quote"]
        if c["section"] == BODY:
            note = re.search(r"소득이\s*없는\s*청년\s*계층", raw)
            if note:
                end = re.search(r"(?m)^[ \t]*\d+\s*-\s*\d+\.", raw[note.end():])
                stop_at = note.end() + end.start() if end else len(raw)
                yield "주석", {**c, "quote": raw[note.end():stop_at],
                              "start": c["start"] + note.end(), "end": c["start"] + stop_at}
            title = re.search(BODY_TITLE, raw)
            if not title:
                continue
            scope = "조건"
            stop = r"《|(?m:^[ \t]*\d+\s*-\s*\d+\.)"
        elif c["section"] == EXTRA:
            title = re.search(TABLE_TITLE, raw)
            scope = "대상별"
            if not title:
                continued = (c["file_name"], c["page"]) in previous
                prefix = "" if continued else YOUTH + r"\s*"
                title = re.search(prefix + r"해당자만\s*제출\s*(?=·\s*거주지가\s*아닌)", raw)
                scope = "해당자"
            if not title:
                continue
            stop = r"신\s*혼\s*부\s*부\s*계\s*층|고\s*령\s*자\s*계\s*층|주\s*거\s*급\s*여\s*수\s*급\s*자"
        else:
            if c["section"] == "공통 제출서류":
                yield "공통", c
            continue
        text = re.split(stop, raw[title.end():], maxsplit=1)[0]
        start = c["start"] + title.end()
        yield scope, {**c, "quote": text, "start": start, "end": start + len(text)}


def combine(pan, topics, extracted, chunks):
    # 미일치 시 대학생용 보완 규칙으로 넘어가지 않도록 정확히 일치한 구간만 전달한다.
    windows = list(scoped(pan, chunks))
    results = {t.label: (extracted, [c for scope, c in windows
                                    if scope == t.scope and re.search(t.pattern, c["quote"], re.S)])
               for t in topics}
    found = dual.combine(pan, topics, results)
    found["pdf_hits"] = bool(windows)
    # 여러 검색 결과를 합친 뒤의 순번은 개별 검색 순위가 아니다.
    for source in found["sources"]:
        for match in source["matches"]:
            match.pop("pdf_rank")
            match["also_extracted"] = match.pop("requirement_rank") is not None
    return found


def local(pan, topics):
    pdf_index.check_pan(pan)
    base = pdf_index.BATCH
    path = base.parent / "processed" / "lh" / f"{pan}_text.json"
    data = json.loads(path.read_text(encoding="utf-8-sig"))
    extracted = base / "chunks" / f"{pan}_chunks.json"
    rows = json.loads(extracted.read_text(encoding="utf-8-sig")) if extracted.exists() else []
    return combine(pan, topics, rows, pdf_index.chunks(pan, data))


def retrieve(client, pan, group, case=None):
    topics = plan(group, case)
    pdf_index.check_pan(pan)
    pdf_index.check_index(client)
    queries = [
        (BODY, "청년 계층 공급대상자 무주택 청년 사회초년생 혼인 월평균소득 자산 자동차 주택청약종합저축"),
        ("공통 제출서류", "개인정보 수집 동의서 예비입주자 중복선정 불가사항 확인서 주민등록표등본"),
        (EXTRA, "청년 계층 사회초년생 국민연금 가입증명서 건강보험자격득실확인서 구직급여 예술활동증명서"),
        (EXTRA, "해당자만 제출 거주지가 아닌 소득 근거지 주택청약종합저축 미가입자 통장 사본"),
    ]
    if group == "early-career":
        queries.append((BODY, "청년 계층 소득이 있는 업무에 종사한 기간 합산 재학 병역의무 제외"))
    extracted, chunks = {}, {}
    vectors = pdf_retriever.vectors([q for _, q in queries])
    for (section, q), vector in zip(queries, vectors, strict=True):
        opts = dict(pan_id=pan, kind="eligibility" if section == BODY else "documents", top_k=12)
        words = dual.search_bm25(client, dual.build_query(q, **opts))
        neighbors = dual.search_knn(client, vector, **opts)
        for row in dual.fuse_rrf(words, neighbors):
            extracted[row["id"]] = row
        for chunk in pdf_retriever.hybrid(client, pan, q, vector, section):
            chunks[chunk["id"]] = chunk
    return combine(pan, topics, list(extracted.values()), chunks.values())
