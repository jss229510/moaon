"""19-2. LH 행복주택 신혼부부와 예비신혼부부의 원문 근거를 구분한다."""
from dataclasses import dataclass
import json
import re

from policy_agent import dual_retriever as dual
from policy_agent import pdf_index, pdf_retriever, policy_evidence
from policy_agent.applicant_groups.youth import BODY, EXTRA, spans


GROUPS = {"newlywed": "신혼부부", "engaged": "예비신혼부부"}
COMMON = "공통 제출서류"


@dataclass(frozen=True)
class Topic:
    label: str
    pattern: str
    scope: str = "조건"

    @property
    def section(self):
        if self.scope in ("조건", "주석", "본문서류"):
            return BODY
        return COMMON if self.scope == "공통" else EXTRA

    @property
    def kind(self):
        return "eligibility" if self.scope in ("조건", "주석") else "documents"


# 번호와 표제는 구간을 찾을 때만 사용한다. 기한, 한도, 퍼센트는 원문 그대로 인용한다.
MARRIED = (
    Topic("신혼부부 · 혼인 상태", r"[①➀]\s*-\s*㉮\s*\(신혼부부\)\s*혼인\s*중인\s*자(?=\s*(?:[①➀②]|$))"),
    Topic("혼인 기간 또는 자녀", r"②\s*혼인\s*기간[^③]{1,75}?또는[^③]{1,65}?자녀[^③]{1,42}?둔\s*자(?=\s*(?:③|$))"),
    Topic("해당 세대의 범위 · 배우자와 가족",
          r"※\s*['‘“]신혼부부[^※]{1,55}?해당\s*세대의\s*범위[^※]{1,380}?등재된\s*사람(?=\s*※)", "주석"),
)
ENGAGED = (
    Topic("예비신혼부부 · 혼인 증명 시점",
          r"[①➀]\s*-\s*㉯\s*\(예비신혼부부\)\s*혼인[^①➀②]{1,80}?혼인사실을\s*증명할\s*수\s*있을\s*것"),
    Topic("대표신청자 지정 · 변경 및 중복 신청 제한",
          r"예비신혼부부의\s*경우\s*당사자[^①➀]{1,100}?대표신청자[^①➀]{1,120}?중복신청[^①➀]{1,28}?처리됨\)"),
    Topic("혼인으로 구성될 세대 · 무주택", r"⑥\s*혼인으로\s*구성될\s*세대의\s*세대구성원\s*모두\s*무주택자일\s*것"),
)
SHARED = (
    Topic("무주택 기준일", r"입주자모집공고일[^,]{0,36}?현재,\s*무주택세대구성원(?:\([^)]{1,70}무주택자\))?"),
    Topic("소득 · 맞벌이와 2인 가구",
          r"③\s*해당\s*세대[^④]{1,110}?월평균소득[^④]{1,130}?맞벌이[^④]{1,110}?맞벌이\s*2인\s*가구[^④]{1,65}?이하일\s*것"),
    Topic("맞벌이 소득의 범위", r"맞벌이\s*부부\s*여부\s*판단기준[^※]{1,175}?소득이\s*있는\s*여부를\s*판단함", "주석"),
    Topic("세대 총자산 · 자동차", r"④\s*해당\s*세대[^⑤]{1,115}?자산가액[^⑤]{1,85}?자동차가액[^⑤]{1,50}?이하\s*일\s*것"),
    Topic("본인 또는 배우자 · 청약저축",
          r"⑤\s*본인\s*또는\s*배우자[^⑥《]{1,80}?주택청약종합저축[^⑥《]{1,65}?증명할\s*수\s*있을\s*것"),
)
BASE_DOCS = tuple(Topic(t.label, t.pattern, "공통") for t in policy_evidence.COMMON) + (
    Topic("금융정보 제공 동의서", r"금융정보\s*등\s*\([^)]{1,35}\)\s*제공\s*동의서", "공통"),
    Topic("자산 보유 사실확인서", r"자산\s*보유\s*사실확인서.{1,130}?증빙을\s*첨부하여\s*제출", "공통"),
)
MARRIED_DOCS = (
    Topic("신혼부부 · 혼인관계증명서", r"신혼부부\s*·\s*공급신청자의\s*혼인관계증명서\s*\([^)]*상세증명서로\s*발급\)", "신혼"),
    Topic("배우자와 세대 분리 시 · 등본 추가", r"배우자와\s*주민등록표상\s*세대\s*분리[^·]{1,76}?추가\s*제출", "등본"),
    Topic("가족관계증명서 · 등본에서 배우자 미확인 시",
          r"주민등록표등본상\s*배우자가\s*확인되지\s*않는\s*경우\s*\([^)]{1,40}\)", "가족"),
)
ENGAGED_DOCS = (
    Topic("신청 시 가구원 명단",
          r"예비신혼부부의\s*경우\s*공급신청시[^※]{1,75}?가구원\s*명단[^※]{1,40}?제출하여야\s*하며", "본문서류"),
    Topic("개인정보 동의서 · 작성 범위", r"예비신혼부부[”’']?로\s*신청하는\s*경우에는\s*혼인으로\s*구성될\s*세대에\s*한하여\s*작성", "공통"),
    Topic("등본 · 예비신혼부부 두 사람", r"예비신혼부부의\s*경우\s*당사자\s*2인\s*모두\s*제출", "등본"),
    Topic("가족관계증명서 · 각각 제출", r"예비신혼부부는\s*대표신청자와\s*예비배우자\s*각각\s*제출", "가족"),
    Topic("신청 확인서", r"행복주택\s*예비신혼부부\s*신청\s*확인서\s*\(공사양식\)", "예비"),
    Topic("세대구성 확인서", r"행복주택\s*예비신혼부부\s*세대구성\s*확인서", "예비"),
    Topic("예비배우자 신분증", r"대표신청자가\s*아닌\s*신청자\s*\(예비배우자\)의\s*신분증\s*사본\s*제출", "예비"),
    Topic("입주 전 · 혼인 및 세대 증빙과 미제출 시 유의사항",
          r"입주\s*전까지\s*신청\s*당시.{1,100}?혼인관계증명서.{1,80}?주민등록표등본.{1,50}?가족관계증명서.{1,120}?계약\s*해지\s*처리됨", "예비"),
)
CONDITIONAL = (
    Topic("소득 근거지 및 배우자 소득 해당 시",
          r"\[거주지가\s*아닌\s*소득\s*근거지[^]]{1,70}?배우자가\s*소득이\s*있는\s*경우\].{1,330}?직장소재지.{1,100}?추가\s*제출", "상황"),
    Topic("국민연금 가입 내역상 예외 시", r"공고일\s*현재\s*소득활동중이나.{1,155}?사업자등록증명.{1,95}?사업소득지급명세서\s*등", "상황"),
    Topic("청약저축 미가입 시", r"공고일\s*현재\s*주택청약종합저축.{1,45}?미가입자는.{1,60}?본인\s*또는\s*배우자가.{1,45}?통장\s*사본\s*제출", "상황"),
)


def plan(group):
    if group not in GROUPS:
        raise ValueError("신혼부부 또는 예비신혼부부를 선택하세요.")
    own, docs = (MARRIED, MARRIED_DOCS) if group == "newlywed" else (ENGAGED, ENGAGED_DOCS)
    return own + SHARED + BASE_DOCS + docs + CONDITIONAL


TITLE = re.compile(r"(?m)^[ \t]*\d+\s*-\s*\d+\.\s*신혼부부(?:\s*[·ㆍ,]\s*한부모가족)?\s*계층")
NEXT = re.compile(r"(?m)^[ \t]*\d+\s*-\s*\d+\.")
DOC_TITLE = re.compile(r"신\s*혼\s*부\s*부\s*계\s*층\s*(?=신혼부부\s*·)")
DOC_END = r"주거약자|주거급여수급자|고령자\s*계층|한부모가족\s*·"


def cut(row, start, end=None):
    text = row["quote"][start:end]
    offset = row["start"] + start
    return {**row, "quote": text, "start": offset, "end": offset + len(text)}


def windows(rows, route):
    """먼저 모집 절에서 해당 유형을 확인한다. 다른 쪽의 단순 언급은 근거로 쓰지 않는다."""
    anchors = []
    for row in rows:
        if row["section"] != BODY:
            continue
        text = row["quote"]
        for title in TITLE.finditer(text):
            stop = NEXT.search(text, title.end())
            block = cut(row, title.end(), stop.start() if stop else None)
            if re.search(route.pattern, block["quote"], re.S):
                anchors.append(block)
    # 같은 공고 안에서도 서로 다른 파일이나 복수의 모집 절을 합치지 않는다.
    if len(anchors) != 1:
        return
    main = anchors[0]
    yield "조건", main
    rows = [r for r in rows if r["file_name"] == main["file_name"]]
    table_pages = {r["page"] for r in rows if r["section"] == EXTRA and DOC_TITLE.search(r["quote"])}
    register_pages = {r["page"] for r in rows if r["section"] == COMMON and "주민등록표등본" in r["quote"]}
    notes_open = True
    for row in rows:
        text, page = row["quote"], row["page"]
        if row["section"] == BODY and page == main["page"]:
            if NEXT.search(text, max(0, main["start"] - row["start"])):
                notes_open = False
        elif row["section"] == BODY and notes_open and main["page"] < page <= main["page"] + 2:
            stop = NEXT.search(text)
            note = cut(row, 0, stop.start() if stop else None)
            yield "주석", note
            yield "본문서류", note
            notes_open = not stop
        elif row["section"] == COMMON:
            yield "공통", row
        elif row["section"] == EXTRA:
            # PDF 표의 공통서류 뒷부분이 추가서류 구간에 포함되는 경우가 있다.
            if page - 1 in register_pages:
                split = re.search(r"배우자와\s*주민등록표상\s*세대\s*분리", text)
                end = re.search(r"주민등록표초본", text)
                if split and end and split.start() < end.start():
                    yield "등본", cut(row, split.start(), end.start())
                family = re.search(r"가족관계증명서\s*\(상세\)", text)
                if family:
                    end = re.search(r"신청인\s*본인기준|O\s*1통", text[family.end():])
                    yield "가족", cut(row, family.start(), family.end() + end.start() if end else None)
            title = DOC_TITLE.search(text)
            if title:
                end = re.search(DOC_END, text[title.end():])
                block = cut(row, title.end(), title.end() + end.start() if end else None)
                boundary = re.search(r"예비\s*신혼부부\s*·", block["quote"])
                yield "신혼", cut(block, 0, boundary.start() if boundary else None)
                if boundary:
                    yield "예비", cut(block, boundary.start())
            if page - 1 in table_pages:
                start = re.search(r"해당자만\s*제출\s*(?=\[거주지가\s*아닌\s*소득\s*근거지[^]]*배우자)", text)
                if start:
                    end = re.search(DOC_END, text[start.end():])
                    yield "상황", cut(row, start.end(), start.end() + end.start() if end else None)


def combine(pan, group, extracted, chunks):
    topics = plan(group)
    rows = spans(pan, chunks)
    parts = list(windows(rows, topics[0]))
    results = {}
    for topic in topics:
        # 정확한 구간 안에서 일치할 때만 기존 이중 검색 대조기를 호출한다.
        hits = [row for scope, row in parts if scope == topic.scope
                and re.search(topic.pattern, row["quote"], re.S)]
        results[topic.label] = (extracted, hits)
    result = dual.combine(pan, topics, results)
    result["pdf_hits"] = bool(rows)
    result["route_found"] = bool(parts)
    for source in result["sources"]:
        for match in source["matches"]:
            match.pop("pdf_rank")
            match["also_extracted"] = match.pop("requirement_rank") is not None
    return result


def local(pan, group):
    pdf_index.check_pan(pan)
    base = pdf_index.BATCH
    path = base.parent / "processed" / "lh" / f"{pan}_text.json"
    data = json.loads(path.read_text(encoding="utf-8-sig"))
    saved = base / "chunks" / f"{pan}_chunks.json"
    extracted = json.loads(saved.read_text(encoding="utf-8-sig")) if saved.is_file() else []
    return combine(pan, group, extracted, pdf_index.chunks(pan, data))


def retrieve(client, pan, group):
    """로그인 정보나 사용자 조건 없이 공개 항목명으로만 검색한다."""
    pdf_index.check_pan(pan)
    pdf_index.check_index(client)
    queries = [
        (BODY, GROUPS[group] + " 신혼부부 한부모가족 계층 입주자모집공고일 혼인기간 대표신청자"),
        (BODY, "예비신혼부부 혼인으로 구성될 세대 월평균소득 맞벌이 자산 자동차 주택청약종합저축"),
        (BODY, "신혼부부 해당 세대 범위 신청자 배우자 가구원 명단 무주택세대구성원"),
        (BODY, "맞벌이부부 여부 판단기준 소득 국민연금 건강보험자격득실확인서"),
        (COMMON, "개인정보 수집 금융정보 동의서 자산 보유 중복선정 불가사항 확인서 주민등록표등본"),
        (EXTRA, "배우자 세대 분리 예비신혼부부 가족관계증명서 각각 제출 주민등록표등본"),
        (EXTRA, "신혼부부 혼인관계증명서 예비신혼부부 신청 확인서 세대구성 확인서 예비배우자 신분증"),
        (EXTRA, "거주지가 아닌 소득 근거지 배우자가 소득이 있는 경우 청약저축 미가입자 통장 사본"),
    ]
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
    return combine(pan, group, list(extracted.values()), chunks.values())
