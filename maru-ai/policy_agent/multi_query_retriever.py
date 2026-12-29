"""

python -m policy_agent.multi_query_retriever --pan-id 2015122300021185 --query "대학생의 신청 조건과 필요한 서류를 알려주세요." --preview
python -m policy_agent.multi_query_retriever --pan-id 2015122300021185 --check-local

--check-local은 저장된 청크와 원문을 대조하는 고정 예제다. 검색 순위는 평가하지 않는다.
"""

import argparse
import json
import re
from dataclasses import dataclass
from getpass import getpass

import httpx

from policy_agent import rag_service as rag
from policy_agent.chunker import BATCH
from policy_agent.elastic_client import create_client
from policy_agent.embedding import URL, embed
from policy_agent.hybrid_retriever import compact, fuse_rrf
from policy_agent.query_analyzer_v2 import SearchPlan, analyze_query, family_ownership, search_with_plan
from policy_agent.retriever import build_query, search_bm25
from policy_agent.vector_retriever import search_knn


@dataclass(frozen=True)
class Topic:
    label: str
    query: str
    # 정규식은 금액·기한을 생성하지 않고 해당 표에서 인용할 범위만 찾는다.
    pattern: str
    section: str = "대학생 계층"

    @property
    def kind(self):
        return "eligibility" if self.section == "대학생 계층" else "documents"


ASSETS = r"④\s*신청자\s*본인의\s*총\s*자산가액[^\n]{1,180}?자동차[^\n]{1,100}?않을\s*것"
CONDITIONS = (
    Topic("학적", "대학생 재학 입학 복학 예정",
          r"①\s*-\s*㉮\s*\(대학생\)[^\n]{1,140}?예정일\s*것"),
    Topic("무주택", "대학생 무주택자 입주자모집공고일",
          r"입주자모집공고일[^\n]{0,40}?현재,\s*무주택자로서\s*아래의\s*요건\(\s*대학생.{1,150}?모두\s*갖춘\s*자"),
    Topic("혼인", "혼인 중이 아닐 것", r"②\s*혼인\s*중이\s*아닐\s*것"),
    Topic("소득", "신청자 부모 본인 월평균소득 합계 가구원수",
          r"③\s*신청자\s*부모와\s*본인의\s*월평균소득.{1,250}?※\s*단,\s*가구원.{1,160}?이하일\s*것"),
    Topic("자산", "신청자 본인 총 자산가액 합산기준", ASSETS),
    Topic("자동차", "자동차가액 산출대상 자동차 소유", ASSETS),
)
DOCUMENTS = (
    Topic("공통 · 동의서", "개인정보 수집 이용 제3자 제공 동의서",
          r"개인정보\s*수집.{1,50}?동의서\s*·\s*대상자.{1,130}?대학생\s*계층[^\n]{1,90}?작성", "공통 제출서류"),
    Topic("공통 · 확인서", "예비입주자 중복선정 불가사항 확인서",
          r"예비입주자\s*중복선정\s*불가사항\s*확인서\s*•\s*\(제출대상\)\s*전체", "공통 제출서류"),
    Topic("공통 · 등본", "주민등록표등본 전부표기",
          r"주민등록표등본\s*\([^)]{0,24}전부표기\)", "공통 제출서류"),
    Topic("대학생 추가 서류", "대학생 재학증명서 입학증명서 휴학증명서 복학 각서",
          r"대학생\s*·\s*재학증명서.{1,350}?(?=\s*X\s*해당\s*대학)", "공급대상자별 추가 제출서류"),
)


def topics_for(plan: SearchPlan):
    """현재 확인한 두 공고의 대학생 일반 질문만 확장한다. 다른 질문은 v2로 보낸다."""
    q = compact(plan.original_query)
    if "대학생" not in q or family_ownership(q) or any(
        word in q for word in ("청년", "취업준비생", "신혼", "고령자", "예술인", "대학원생",
                               "가족관계", "단절", "발급", "대리인", "졸업예정")
    ):
        return ()
    topics = ()
    if plan.intent in ("eligibility", "both"):
        focus = {"소득": "소득", "자산": "자산", "자동차": "자동차", "차량": "자동차",
                 "무주택": "무주택", "혼인": "혼인", "결혼": "혼인",
                 "휴학": "학적", "복학": "학적", "재학": "학적"}
        chosen = {topic for word, topic in focus.items() if word in q}
        if chosen and not any(w in q for w in ("전체", "신청조건", "신청자격", "모든조건")):
            topics = tuple(t for t in CONDITIONS if t.label in chosen)
        elif any(w in q for w in ("조건", "자격", "요건", "신청가능", "신청할수")):
            topics = CONDITIONS
        else:
            return ()
    if plan.intent in ("documents", "both"):
        topics += DOCUMENTS[:3] if "공통" in q and "추가" not in q else DOCUMENTS
    return topics


def ranked_candidates(client, pan, topics):
    """모든 질문을 한 번에 임베딩하고, 항목별로 독립적인 RRF 순위를 계산한다."""
    texts = [f"대학생 계층 {t.query}" for t in topics]
    with httpx.Client(base_url=URL, timeout=120, trust_env=False) as ollama:
        vectors = embed(ollama, texts)
    ranked = {}
    for topic, vector in zip(topics, vectors, strict=True):
        options = dict(pan_id=pan, kind=topic.kind, top_k=12)
        words = search_bm25(client, build_query(topic.query, **options))
        neighbors = search_knn(client, vector, **options)
        ranked[topic.label] = fuse_rrf(words, neighbors)
    return ranked


def sections(pages):
    """다음 계층의 조건이나 다른 표를 읽지 않도록 원문 구간을 페이지별로 자른다."""
    current = None
    result = {}
    for page, text in sorted(pages.items()):
        for line in text.splitlines(keepends=True):
            heading = re.match(r"^\s*\d+\s*-\s*\d+\s*[.．]\s*(.+)", line)
            if heading:
                current = "대학생 계층" if compact(heading[1]) == "대학생계층" else None
            elif line.lstrip().startswith("■"):
                title = compact(line.lstrip()[1:])
                if title in ("공통제출서류", "공급대상자별추가제출서류"):
                    current = "공통 제출서류" if title == "공통제출서류" else "공급대상자별 추가 제출서류"
                elif current != "대학생 계층":
                    current = None
            if current:
                part = result.setdefault(current, {})
                part[page] = part.get(page, "") + line
    return result


def ranked_excerpt(topic, text):
    """표현이 다른 공고에도 쓸 수 있도록 독립적으로 읽을 수 있는 원문 후보를 찾는다."""
    q = compact(text)
    if len(q) > 400:
        return False
    if topic.label == "학적":
        return "대학생" in q and "재학" in q and "복학" in q and "예정" in q
    if topic.label == "무주택":
        return "공고일" in q and "무주택자" in q and "대학생" in q
    if topic.label == "혼인":
        return "혼인중이아닐것" in q or "미혼일것" in q
    if topic.label == "소득":
        return all(w in q for w in ("부모", "본인", "월평균소득", "가구원", "이하", "1인", "2인"))
    if topic.label == "자산":
        return all(w in q for w in ("본인", "총자산", "이하")) and not q.endswith("이고")
    if topic.label == "자동차":
        return "자동차" in q and "소유" in q and "않" in q
    return False


def collect_topics(pan, topics, ranked, *, local=False):
    """검색 결과를 PDF 해당 구간에 연결한다. 확인되지 않은 항목은 미확인으로 둔다."""
    file_id, name, pages = rag.load_pages(pan)
    blocks = sections(pages)
    evidence, missing = {}, []
    for topic in topics:
        section = blocks.get(topic.section, {})
        candidates = []
        for rank, row in enumerate(ranked.get(topic.label, []), 1):
            if (row["pan_id"] != pan or str(row["file_id"]) != file_id
                    or row["file_name"] != name or row["type"] != topic.kind):
                continue
            excerpt = rag.clean(row.get("quote") or "")
            quote = compact(excerpt)
            # '미혼일 것'처럼 짧지만 완결된 조건도 허용한다.
            if (len(quote) >= 6 or (topic.label == "혼인" and "미혼일것" in quote)) and (
                quote in compact(section.get(row["page"], ""))
            ):
                candidates.append((rank, row["page"], quote, excerpt))

        # 인용문이 표의 절반만 포함해도 원문에서 문장·예외를 함께 복구한다.
        matches = []
        for page, block in section.items():
            for match in re.finditer(topic.pattern, block, re.S):
                text = rag.clean(match[0])
                key = compact(text)
                rank = next((i for i, p, q, _ in candidates
                             if page == p and (q in key or key in q)), None)
                matches.append((rank, page, text))
        found = [m for m in matches if m[0] is not None]
        if not matches:
            found = [(i, p, text) for i, p, _, text in candidates if ranked_excerpt(topic, text)]
        if found:
            rank, page, text = min(found, key=lambda m: m[0])
            origin = "청크 대조" if local else f"검색 + 원문 (RRF {rank}위)"
        elif len(matches) == 1:
            # 일부 공통 서류는 아직 인덱스에 없다. 유일한 원문 일치만 별도 표시한다.
            _, page, text = matches[0]
            origin = "원문 보완"
        else:
            missing.append(topic.label)
            continue
        key = (topic.kind, page, compact(text))
        source = evidence.setdefault(key, dict(id=len(evidence) + 1, type=topic.kind,
            page=page, quote=text, labels=[], origins={}))
        source["labels"].append(topic.label)
        source["origins"][topic.label] = origin
    return name, list(evidence.values()), missing


def retrieve(client, plan, pan):
    if not pan.isdecimal():
        raise ValueError("공고 번호는 숫자만 입력하세요.")
    if family_ownership(plan.original_query) and not plan.applicant_group:
        raise ValueError("주택 소유 질문에는 대학생, 청년 등 신청 계층을 명시하세요.")
    topics = topics_for(plan)
    if not topics:
        rows = search_with_plan(client, plan, pan_id=pan, top_k=10)
        name, sources = rag.collect_sources(plan, pan, rows)
        return name, sources, []
    ranked = ranked_candidates(client, pan, topics)
    if not any(ranked.values()):
        raise RuntimeError("검색 후보가 없습니다. 공고 번호와 Elasticsearch 색인 상태를 확인하세요.")
    return collect_topics(pan, topics, ranked)


def check_local(pan):
    """실제 검색 서버 없이 대학생 조건과 서류를 기존 공고 청크 전체와 대조한다."""
    if not pan.isdecimal():
        raise ValueError("공고 번호는 숫자만 입력하세요.")
    path = BATCH / "chunks" / f"{pan}_chunks.json"
    rows = json.loads(path.read_text(encoding="utf-8-sig"))
    topics = CONDITIONS + DOCUMENTS
    return collect_topics(pan, topics, {t.label: rows for t in topics}, local=True)


def main():
    parser = argparse.ArgumentParser(description="공고 한 건의 항목별 검색과 원문 대조")
    parser.add_argument("--pan-id", required=True)
    choice = parser.add_mutually_exclusive_group(required=True)
    choice.add_argument("--query")
    choice.add_argument("--check-local", action="store_true", help="대학생 예제만 로컬 대조")
    parser.add_argument("--preview", action="store_true", help="검색 근거만 표시")
    args = parser.parse_args()
    if not args.pan_id.isdecimal():
        parser.error("공고 번호는 숫자만 입력하세요.")
    try:
        if args.check_local:
            print("로컬 대조 · 고정 대학생 예제 · Elasticsearch/Ollama 호출 없음")
            name, sources, missing = check_local(args.pan_id)
            topics = CONDITIONS + DOCUMENTS
        else:
            plan = analyze_query(args.query)
            if family_ownership(plan.original_query) and not plan.applicant_group:
                parser.error("주택 소유 질문에는 대학생, 청년 등 신청 계층을 명시하세요.")
            topics = topics_for(plan)
            print("검색 항목", " / ".join(t.label for t in topics) or "기존 v2 검색")
            with create_client(getpass("Elasticsearch 비밀번호 입력: ")) as client:
                name, sources, missing = retrieve(client, plan, args.pan_id)
        print(f"\n공고 {args.pan_id} · {name}")
        if topics:
            fallback = sum(origin == "원문 보완" for s in sources for origin in s["origins"].values())
            verified = len(topics) - len(missing)
            method = "청크 대조" if args.check_local else "검색 일치"
            print(f"계획한 항목 중 근거 확인 {verified}/{len(topics)}"
                  f" · {method} {verified-fallback} · 원문 보완 {fallback}")
            print("미확인 항목", ", ".join(missing) or "없음")
        if args.check_local or args.preview or not topics:
            for s in sources:
                detail = " / ".join(f"{k} · {v}" for k, v in s.get("origins", {}).items())
                print(f"[{s['id']} · {rag.LABEL[s['type']]} · {s['page']}쪽] {detail}\n{s['quote']}")
        if not sources:
            print("근거를 확인할 수 없어 답변을 보류합니다.")
        elif not args.check_local and not args.preview:
            if topics:
                # 기존 LLM의 최대 5문장 제한으로 조건이 다시 누락되지 않게 원문을 인용한다.
                claims = [("·".join(s["labels"]) + " — " + line, s) for s in sources
                          for line in re.split(r"\s+-\s+(?=다음\s*학기)", s["quote"])]
            else:
                claims = rag.generate_answer(plan, sources)
            rag.print_answer(plan, claims)
        if topics:
            print("선택한 항목의 원문 일부입니다. 가산·예외·추가 서류는 공고를 확인하세요.")
    except httpx.HTTPStatusError as exc:
        parser.error(f"{exc.request.url.path} HTTP {exc.response.status_code}")
    except (OSError, ValueError, RuntimeError, KeyError, httpx.RequestError) as exc:
        parser.error(str(exc))


if __name__ == "__main__":
    main()
