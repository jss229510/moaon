"""19-3. 신혼부부와 같은 절에 실린 한부모가족 근거를 별도로 대조한다."""
import json
import re

from policy_agent import dual_retriever as dual
from policy_agent import pdf_index, pdf_retriever
from policy_agent.applicant_groups import newlywed as family
from policy_agent.applicant_groups.newlywed import BODY, COMMON, EXTRA, Topic


ROUTE = Topic("한부모가족 · 자녀 연령과 태아 포함 여부",
              r"[①➀]\s*-\s*㉰\s*\(한부모가족\)\s*\d+\s*세\s*이하\s*자녀를\s*둔\s*한부모인\s*자"
              r"(?:\s*\(\s*태아\s*포함\s*\))?(?:\s*\(출생일[^)]{1,70}\))?(?=\s*②)")
CONDITIONS = (
    ROUTE,
    Topic("한부모가족 적용 항목", r"한부모가족은\s*[①➀]\s*-\s*㉰와\s*③\s*[～~∼]\s*⑤를\s*모두\s*갖춘\s*자"),
    Topic("부 또는 모와 자녀의 등본", r"한부모가족은\s*부\s*또는\s*모와\s*자녀가\s*동일\s*주민등록등본에\s*등재된\s*경우를\s*말함", "주석"),
    Topic("무주택 기준일", r"입주자모집공고일[^,]{0,36}?현재,\s*무주택세대구성원"),
    Topic("세대 전체의 주택 소유 여부", r"무주택세대구성원이란\s*해당\s*세대\s*구성원\s*전원이\s*주택을\s*소유하지\s*않는\s*것을\s*말함", "주석"),
    # 맞벌이 부부의 수치와 한부모가족에게 적용할 일반 기준을 한 문장으로 요약하지 않는다.
    Topic("월평균소득 · 일반 기준", r"③\s*해당\s*세대[^④]{1,100}?월평균소득[^④]{1,110}?\d+\s*퍼센트\s*이하(?=\s*\(맞벌이)"),
    Topic("월평균소득 · 2인 가구", r"가구원\s*수가\s*2인인\s*경우에는\s*\d+\s*퍼센트(?=\s*,\s*맞벌이)"),
    Topic("세대 총자산과 자동차", r"④\s*해당\s*세대[^⑤]{1,115}?자산가액[^⑤]{1,85}?자동차가액[^⑤]{1,50}?이하\s*일\s*것"),
    # 뒤의 단서가 잘리면 배우자 규정을 그대로 적용하지 않고 미확인으로 남긴다.
    Topic("청약저축 · 한부모가족은 본인만 해당",
          r"⑤\s*본인[^⑥《]{1,100}?주택청약종합저축[^⑥《]{1,85}?증명할\s*수\s*있을\s*것"
          r"\s*\(단,\s*한부모가족은\s*본인만\s*해당\)"),
    Topic("출생자녀 가산 · 인정 범위", r"출산자녀는[^※]{1,120}?입양자녀\s*및\s*태아\s*포함[^※]{1,150}?최대\s*\d+자녀로\s*인정"
          r"\s*\(단,[^※]{1,110}?한함,\s*이하\s*동일\)", "주석"),
)
DOCUMENTS = (
    *family.BASE_DOCS,
    Topic("가족관계증명서 · 상세", r"가족관계증명서\s*\(상세\)\s*·[^·]{1,65}?한부모가족[”’']?으로\s*신청하는\s*경우", "가족"),
    Topic("주소 또는 세대주 변동 시 · 초본", r"주민등록표초본\s*\([^)]{1,25}\)\s*\[해당자만\s*제출\]"
          r"[^※]{0,12}※.{1,145}?주소\s*또는\s*세대주\s*변동이\s*있는\s*자", "추가"),
    Topic("청약저축 미가입 시 · 본인 통장 사본", r"공고일\s*현재\s*주택청약저축\s*미가입자[^※]{1,90}?통장\s*사본"
          r"[^※]{1,80}?해지\s*처리됨\s*\(단,\s*한부모가족은\s*본인만\s*해당\)", "본문서류"),
    Topic("태아 인정 또는 가산 신청 시 · 임신진단서",
          r"임신진단서\s*\[해당자만\s*제출\].{1,170}?한부모가정.{1,85}?태아를\s*인정받고자\s*하는\s*경우"
          r"\s*·\s*태아가\s*있어.{1,55}?인정\s*받으려는\s*경우", "추가"),
    Topic("입양자녀 가산 신청 시 · 입양관계증명서",
          r"입양관계증명서\s*\[해당자만\s*제출\].{1,50}?입양자녀가\s*있어.{1,55}?인정\s*받으려는\s*경우", "추가"),
)
TOPICS = CONDITIONS + DOCUMENTS


def combine(pan, extracted, chunks):
    rows = family.spans(pan, chunks)
    # ①-㉰가 실제 모집 절에서 확인된 경우에만 같은 PDF의 서류를 연결한다.
    windows = list(family.windows(rows, ROUTE))
    if windows:
        main = windows[0][1]
        for row in rows:
            if row["file_name"] != main["file_name"] or row["section"] != EXTRA:
                continue
            # 표 추출 순서상 공통서류 일부가 '추가 제출서류' 쪽에 들어간다.
            text = row["quote"]
            family_row = re.search(r"가족관계증명서\s*\(상세\)\s*·[^·]{1,65}?한부모가족", text)
            if family_row:
                stop = re.search(r"청\s*년\s*계\s*층|주거약자|주거급여수급자", text[family_row.end():])
                end = family_row.end() + stop.start() if stop else None
                windows.append(("추가", family.cut(row, 0, end)))
    results = {}
    for topic in TOPICS:
        hits = [row for scope, row in windows if scope == topic.scope
                and re.search(topic.pattern, row["quote"], re.S)]
        results[topic.label] = (extracted, hits)
    found = dual.combine(pan, TOPICS, results)
    found["route_found"] = bool(windows)
    found["pdf_hits"] = bool(rows)
    for source in found["sources"]:
        for match in source["matches"]:
            # 합친 검색 후보의 위치를 원래 검색 순위로 노출하지 않는다.
            match.pop("pdf_rank")
            match["also_extracted"] = match.pop("requirement_rank") is not None
    return found


def local(pan):
    pdf_index.check_pan(pan)
    base = pdf_index.BATCH
    path = base.parent / "processed" / "lh" / f"{pan}_text.json"
    data = json.loads(path.read_text(encoding="utf-8-sig"))
    saved = base / "chunks" / f"{pan}_chunks.json"
    rows = json.loads(saved.read_text(encoding="utf-8-sig")) if saved.is_file() else []
    return combine(pan, rows, pdf_index.chunks(pan, data))


QUERIES = (
    (BODY, "신혼부부 한부모가족 계층 자녀 태아 포함 입주자모집공고일 무주택세대구성원"),
    (BODY, "해당세대 월평균소득 2인 가구 자산가액 자동차가액 주택청약종합저축 한부모가족 본인만 해당"),
    (BODY, "한부모가족 부 또는 모와 자녀 동일주민등록등본 출산자녀 입양자녀 태아"),
    (BODY, "한부모가족 본인만 해당 주택청약저축 미가입자 입주 전 청약통장 사본"),
    (COMMON, "개인정보 수집 금융정보 동의서 자산 보유 중복선정 불가사항 확인서 주민등록표등본"),
    (EXTRA, "가족관계증명서 상세 한부모가족 주민등록표초본 주소 세대주 변동"),
    (EXTRA, "임신진단서 한부모가정 태아 입양관계증명서 소득 자산기준 상향"),
)


def retrieve(client, pan):
    pdf_index.check_pan(pan)
    pdf_index.check_index(client)
    extracted, chunks = {}, {}
    vectors = pdf_retriever.vectors([q for _, q in QUERIES])
    for (section, q), vector in zip(QUERIES, vectors, strict=True):
        opts = dict(pan_id=pan, kind="eligibility" if section == BODY else "documents", top_k=12)
        words = dual.search_bm25(client, dual.build_query(q, **opts))
        neighbors = dual.search_knn(client, vector, **opts)
        for row in dual.fuse_rrf(words, neighbors):
            extracted[row["id"]] = row
        for row in pdf_retriever.hybrid(client, pan, q, vector, section):
            chunks[row["id"]] = row
    return combine(pan, list(extracted.values()), chunks.values())
