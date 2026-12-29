"""19-4. 행복주택 고령자와 주거급여수급자 모집 절을 분리해 인용한다."""
import json
import re

from policy_agent import dual_retriever as dual
from policy_agent import pdf_index, pdf_retriever, policy_evidence
from policy_agent.applicant_groups.newlywed import BODY, COMMON, EXTRA, BASE_DOCS, Topic, cut
from policy_agent.applicant_groups.youth import spans

GROUPS = {"senior": "고령자", "housing-benefit": "주거급여수급자"}
HOMELESS = Topic("세대 구성원 전원의 무주택 여부",
                 r"무주택세대구성원이란\s*해당\s*세대\s*구성원\s*전원이\s*주택을\s*소유하지\s*않는\s*것을\s*말함", "주석")
SENIOR = (
    Topic("고령자 · 기준일과 무주택 및 연령",
          r"입주자모집공고일\s*현재,?\s*무주택세대구성원으로서[^①]{1,70}?\d+\s*세\s*이상인\s*자"),
    Topic("세대 소득 · 일반 기준과 1인 및 2인 가구",
          r"[①➀]\s*해당\s*세대의\s*월평균소득[^②]{1,120}?퍼센트\s*이하\s*※\s*단,"
          r"[^②]{1,60}?1인[^②]{1,50}?2인[^②]{1,50}?퍼센트\s*이하일\s*것"),
    Topic("7인 이상 가구 · 소득 산정", r"7인\s*이상의\s*가구는\s*6인\s*가구[^②]{1,90}?합산하여\s*산정"),
    Topic("세대 총자산과 자동차",
          r"②\s*해당\s*세대가\s*보유하고\s*있는\s*총\s*자산가액[^《]{1,90}?자동차가액[^《]{1,45}?이하(?=\s*(?:《|$))"),
    Topic("출생자녀 가산 · 적용 조건은 원문 확인",
          r"《\s*고령자\s*계층\s*출생자녀[^》]{1,65}》\s*\*\s*가산\s*적용[^※]{1,90}?가산(?=\s*※)"),
    Topic("고령자 · 해당 세대 범위",
          r"[‘“']?고령자[‘’”']?의\s*해당\s*세대의\s*범위[^※]{1,400}?등재된\s*사람(?=\s*※)", "주석"),
    HOMELESS,
)
BENEFIT = (
    Topic("주거급여수급자 · 기준일과 무주택",
          r"입주자모집공고일\s*현재,?\s*무주택세대구성원인\s*주거급여\s*수급자"),
    Topic("수급권자 또는 수급자",
          r"[‘“']?주거급여수급자[‘’”']?란\s*「주거급여법」[^※]{1,75}?수급권자\s*또는\s*수급자를\s*말함", "주석"),
    Topic("주거급여수급자 · 해당 세대 범위",
          r"[‘“']?주거급여수급자[‘’”']?의\s*해당\s*세대란\s*①[^※]{1,350}?⑤[^※]{1,135}?등재된\s*사람(?=\s*※)", "주석"),
    HOMELESS,
)
CONDITIONAL = (
    Topic("세대 분리 시 · 배우자 등본",
          r"배우자와\s*주민등록표상\s*세대\s*분리[^·]{1,76}?추가\s*제출", "등본"),
    Topic("주소 또는 세대주 변동 시 · 초본",
          r"주민등록표초본\s*\([^)]{1,25}\)\s*\[해당자만\s*제출\].{1,165}?주소\s*또는\s*세대주\s*변동이\s*있는\s*자", "등본"),
    Topic("가족관계증명서(상세) · 배우자 미확인 또는 세대 확인 시",
          r"주민등록표등본상\s*배우자가\s*확인되지[^·]{1,105}?배우자가\s*없는\s*경우에도[^·]{1,25}?"
          r"제출\s*·\s*신청자가\s*세대주가\s*아닌[^·]{1,75}?확인\s*필요한\s*경우", "가족"),
)
CERTIFICATE = Topic("주거급여 수급자증명서", r"\(필수\s*제출\)\s*주거급여\s*수급자증명서", "증명")
EXEMPTIONS = (
    Topic("작성 제외 · 금융정보 등 제공 동의서",
          r"[“‘']?주거급여수급자[”’']?로\s*신청하는\s*경우에는\s*[‘“']?금융정보\s*등\s*제공\s*동의서[’”']?\s*작성\s*제외", "공통"),
    Topic("작성 제외 · 자산 보유 사실확인서",
          r"자산\s*보유\s*사실확인서(?:(?!예비입주자|금융정보|주민등록표등본|1통).){0,350}?"
          r"[“‘']?주거급여수급자[”’']?로\s*신청하는\s*경우에는\s*작성\s*제외", "공통"),
)


def plan(group):
    if group == "senior":
        return SENIOR + BASE_DOCS + CONDITIONAL
    if group == "housing-benefit":
        common = tuple(Topic(t.label, t.pattern, "공통") for t in policy_evidence.COMMON)
        return BENEFIT + common + (CERTIFICATE,) + CONDITIONAL + EXEMPTIONS
    raise ValueError("고령자 또는 주거급여수급자를 선택하세요.")


HEADING = re.compile(r"(?m)^[ \t]*\d+\s*-\s*\d+\.\s*(고령자|주거급여\s*수급자)(?:\s*계층)?[ \t]*$")
BOUNDARY = re.compile(r"(?m)^[ \t]*(?:\d+(?:\s*-\s*\d+)?\.(?!\d)|■\s*(?:주거약자|경쟁\s*시))")


def section_windows(rows, group, route):
    """같은 쪽의 다음 계층에서 멈추고, 계층명이 명시된 세대 범위 주석만 이어 읽는다."""
    name = GROUPS[group]
    mains = []
    for row in rows:
        if row["section"] != BODY:
            continue
        for heading in HEADING.finditer(row["quote"]):
            if "".join(heading[1].split()) != name:
                continue
            stop = BOUNDARY.search(row["quote"], heading.end())
            block = cut(row, heading.end(), stop.start() if stop else None)
            if re.search(route.pattern, block["quote"], re.S):
                mains.append((block, bool(stop)))
    if len(mains) != 1:
        return
    main, closed = mains[0]
    yield "조건", main
    rows = [r for r in rows if r["file_name"] == main["file_name"]]
    notes = [main]
    if not closed:
        notes += [r for r in rows if r["section"] == BODY and r["page"] == main["page"] + 1]
    for row in notes:
        stop = BOUNDARY.search(row["quote"])
        text = row["quote"][:stop.start() if stop else None]
        marker = re.search(r"※\s*[‘“']?" + name + r"[‘’”']?의\s*해당\s*세대", text)
        if marker:
            yield "주석", cut(row, marker.start(), len(text))
    common_pages = {r["page"] for r in rows if r["section"] == COMMON}
    for row in rows:
        text = row["quote"]
        if row["section"] == COMMON:
            yield "공통", row
        if row["section"] != EXTRA:
            continue
        if row["page"] - 1 in common_pages:
            # 공통 서류의 등본·가족관계증명서 표가 PDF에서 다음 장으로 넘어간다.
            start = re.search(r"배우자와\s*주민등록표상\s*세대\s*분리", text)
            family = re.search(r"가족관계증명서\s*\(상세\)", text)
            if start and family and start.start() < family.start():
                yield "등본", cut(row, start.start(), family.start())
            if family:
                end = re.search(r"·\s*출생자녀|·\s*신혼부부|O\s*1통", text[family.end():])
                yield "가족", cut(row, family.start(), family.end() + end.start() if end else None)
        if group == "housing-benefit":
            header = re.search(r"(?m)^[ \t]*주거급여\s*수급자\s*\[해당자만\s*제출\]", text)
            if header:
                end = re.search(r"우선공급|주거약자|고령자|한부모가족", text[header.end():])
                yield "증명", cut(row, header.end(), header.end() + end.start() if end else None)


def combine(pan, group, extracted, chunks):
    topics = plan(group)
    rows = spans(pan, chunks)
    windows = list(section_windows(rows, group, topics[0]))
    results = {}
    for t in topics:
        candidates = [row for scope, row in windows
                      if scope == t.scope and re.search(t.pattern, row["quote"], re.S)]
        results[t.label] = (extracted, candidates)
    found = dual.combine(pan, topics, results)
    found.update(route_found=bool(windows), pdf_hits=bool(rows))
    for source in found["sources"]:
        for match in source["matches"]:
            match.pop("pdf_rank")
            match["also_extracted"] = match.pop("requirement_rank") is not None
        source["exempt"] = any(m["label"].startswith("작성 제외") for m in source["matches"])
    return found


def local(pan, group):
    pdf_index.check_pan(pan)
    base = pdf_index.BATCH
    path = base.parent / "processed" / "lh" / f"{pan}_text.json"
    data = json.loads(path.read_text(encoding="utf-8-sig"))
    saved = base / "chunks" / f"{pan}_chunks.json"
    rows = json.loads(saved.read_text(encoding="utf-8-sig")) if saved.is_file() else []
    return combine(pan, group, rows, pdf_index.chunks(pan, data))


def retrieve(client, pan, group):
    pdf_index.check_pan(pan)
    plan(group)
    pdf_index.check_index(client)
    name = GROUPS[group]
    queries = [
        (BODY, f"{name} 공급대상자 입주자모집공고일 현재 무주택세대구성원"),
        (BODY, f"{name} 해당 세대 범위 주민등록표 신청자 주택 소유"),
        (COMMON, "개인정보 동의서 예비입주자 중복선정 불가사항 확인서 주민등록표등본"),
        (COMMON, f"{name} 금융정보 등 제공 동의서 자산 보유 사실확인서 작성 제외"),
        (EXTRA, "배우자 세대 분리 주민등록표초본 주소 변동 가족관계증명서 상세"),
    ]
    if group == "senior":
        queries.append((BODY, "고령자 세대 월평균소득 가구원수 1인 2인 자산가액 자동차가액 가산"))
    else:
        queries.extend([(BODY, "주거급여수급자 주거급여법 수급권자 또는 수급자"),
                        (EXTRA, "주거급여수급자 필수 제출 주거급여 수급자증명서")])
    extracted, chunks = {}, {}
    vectors = pdf_retriever.vectors([q for _, q in queries])
    for (section, q), vector in zip(queries, vectors, strict=True):
        opts = dict(pan_id=pan, kind="eligibility" if section == BODY else "documents", top_k=12)
        words = dual.search_bm25(client, dual.build_query(q, **opts))
        neighbors = dual.search_knn(client, vector, **opts)
        for row in dual.fuse_rrf(words, neighbors):
            extracted[row["id"]] = row
        for row in pdf_retriever.hybrid(client, pan, q, vector, section):
            chunks[row["id"]] = row
    return combine(pan, group, list(extracted.values()), chunks.values())
