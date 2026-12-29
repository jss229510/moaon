"""두 Elasticsearch 인덱스를 읽어 대학생 지원 조건과 서류의 근거를 대조한다.

python -m policy_agent.dual_retriever --pan-id 2015122300021185 --common
python -m policy_agent.dual_retriever --pan-id 2015122300021142 --student
python -m policy_agent.dual_retriever --pan-id 2015122300021185 --query "대학생의 소득 기준은?" --json
"""
import argparse
import json
import re
from getpass import getpass

import httpx

from policy_agent import multi_query_retriever as multi
from policy_agent import pdf_retriever as pdf
from policy_agent.elastic_client import create_client
from policy_agent.hybrid_retriever import compact, fuse_rrf
from policy_agent.pdf_index import check_index, check_pan
from policy_agent.query_analyzer_v2 import analyze_query
from policy_agent.retriever import build_query, search_bm25
from policy_agent.vector_retriever import search_knn


def search_both(client, pan, topics):
    """항목당 질문 벡터 하나를 생성해 두 인덱스의 kNN 검색에 공유한다."""
    check_pan(pan)
    check_index(client)
    texts = [f"대학생 계층 {t.query}" for t in topics]
    results = {}
    for topic, vector in zip(topics, pdf.vectors(texts), strict=True):
        options = dict(pan_id=pan, kind=topic.kind, top_k=12)
        words = search_bm25(client, build_query(topic.query, **options))
        neighbors = search_knn(client, vector, **options)
        extracted = fuse_rrf(words, neighbors)
        original = pdf.hybrid(client, pan, topic.query, vector, topic.section)
        results[topic.label] = (extracted, original)
    return results


def in_same_file(pan, row, chunk):
    # 단일 파일의 원문 추출기가 저장하는 <pan>.pdf 별칭을 허용한다.
    return (row["pan_id"] == pan == chunk["pan_id"]
            and row["page"] == chunk["page"]
            and (row["file_name"] == chunk["file_name"]
                 or (chunk["file_name"] == f"{pan}.pdf" and str(row["file_id"]) == "1")))


def candidates(pan, topic, extracted, original):
    """답변에 인용하는 문자열은 항상 원문 청크 내부의 실제 구간이다."""
    for pdf_rank, chunk in enumerate(original, 1):
        if chunk["pan_id"] != pan or chunk["section"] != topic.section:
            continue
        raw = chunk["quote"]
        aligned = []
        for rank, row in enumerate(extracted, 1):
            if row["type"] != topic.kind or not in_same_file(pan, row, chunk):
                continue
            quote = row.get("quote") or ""
            key = compact(quote)
            if len(key) < 5 or key not in compact(raw):
                continue
            # 두 조건이 같은 문장 안에 있어도 서로 다른 절만 검색된 경우를 구분한다.
            if topic.label == "자동차" and "자동차" not in key:
                continue
            if topic.label == "자산" and "자산" not in key:
                continue
            aligned.append((rank, key, quote))

        matches = list(re.finditer(topic.pattern, raw, re.S))
        if not matches:
            # 다른 문구의 공고는 기존 선별 규칙과 원문 내 정확한 위치를 모두 확인한다.
            for _, _, quote in aligned:
                if multi.ranked_excerpt(topic, quote):
                    match = re.search(r"\s*".join(map(re.escape, quote.split())), raw)
                    if match:
                        matches.append(match)
        for match in matches:
            key = compact(match[0])
            req_rank = next((rank for rank, q, _ in aligned if q in key or key in q), None)
            yield {
                "file_name": chunk["file_name"], "page": chunk["page"],
                "start": chunk["start"] + match.start(), "end": chunk["start"] + match.end(),
                "quote": match[0], "pdf_rank": pdf_rank, "requirement_rank": req_rank,
            }


def combine(pan, topics, results):
    """항목별로 두 검색에서 일치한 근거를 우선한다. 원문이 없으면 보류한다."""
    sources, missing = {}, []
    both = 0
    for topic in topics:
        rows, chunks = results[topic.label]
        best = min(candidates(pan, topic, rows, chunks),
                   key=lambda c: (c["requirement_rank"] is None, c["pdf_rank"],
                                  c["requirement_rank"] or 0), default=None)
        if best is None:
            missing.append(topic.label)
            continue
        key = tuple(best[k] for k in ("file_name", "page", "start", "end"))
        source = sources.setdefault(key, {
            "id": len(sources) + 1, "type": topic.kind, "file_name": best["file_name"],
            "page": best["page"], "start": best["start"], "end": best["end"],
            "quote": best["quote"], "matches": [],
        })
        both += int(best["requirement_rank"] is not None)
        source["matches"].append({"label": topic.label, "pdf_rank": best["pdf_rank"],
                                  "requirement_rank": best["requirement_rank"]})
    return {
        "pan_id": pan, "planned": len(topics), "both": both,
        "pdf_only": len(topics) - both - len(missing), "missing": missing,
        "sources": list(sources.values()),
        "requirements_hits": any(rows for rows, _ in results.values()),
        "pdf_hits": any(chunks for _, chunks in results.values()),
    }


def retrieve(client, pan, topics):
    if not topics:
        raise ValueError("검색할 항목이 없습니다.")
    return combine(pan, topics, search_both(client, pan, topics))


def display(result):
    print(f"공고 {result['pan_id']} · 로컬 원문 보완 없음")
    print(f"근거 확인 {result['both'] + result['pdf_only']}/{result['planned']}"
          f" · 두 인덱스 일치 {result['both']} · PDF만 일치 {result['pdf_only']}")
    if not result["requirements_hits"]:
        print("추출 인덱스 후보가 없습니다. 해당 공고의 색인 상태를 확인하세요.")
    if not result["pdf_hits"]:
        print("해당 구간의 PDF 후보가 없습니다. 원문 색인과 구간명을 확인하세요.")
    for source in result["sources"]:
        labels = []
        for item in source["matches"]:
            labels.append(f"{item['label']} (추출 {item['requirement_rank'] or '-'} / PDF {item['pdf_rank']})")
        print(f"\n[{source['id']} · {source['page']}쪽] {' · '.join(labels)}")
        print(" ".join(source["quote"].split()))
    print("\n미확인 항목", ", ".join(result["missing"]) or "없음")
    print("괄호 속 숫자는 각 검색의 RRF 순위입니다. 일부 인용만으로 자격이나 서류 전체를 판단할 수 없습니다.")


def main():
    parser = argparse.ArgumentParser(description="LH 대학생 근거 통합 조회")
    parser.add_argument("--pan-id", required=True)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--common", action="store_true", help="공통 서류 3개 항목")
    mode.add_argument("--student", action="store_true", help="대학생 조건·서류 10개 항목")
    mode.add_argument("--query", help="대학생 관련 조건·서류 질문을 Qwen으로 분석")
    parser.add_argument("--json", action="store_true", help="통합 결과를 JSON으로 출력")
    args = parser.parse_args()
    try:
        check_pan(args.pan_id)
        if args.query is not None:
            topics = multi.topics_for(analyze_query(args.query))
            if not topics:
                parser.error("이 예제는 대학생 일반 조건 및 제출 서류 질문만 지원합니다.")
        else:
            topics = multi.DOCUMENTS[:3] if args.common else multi.CONDITIONS + multi.DOCUMENTS
        with create_client(getpass("Elasticsearch 비밀번호 입력: ")) as client:
            result = retrieve(client, args.pan_id, topics)
        if args.json:
            print(json.dumps(result, ensure_ascii=False, indent=2))
        else:
            display(result)
    except httpx.HTTPStatusError as exc:
        parser.error(f"{exc.request.url.path} HTTP {exc.response.status_code}")
    except (OSError, ValueError, RuntimeError, KeyError, TypeError, httpx.RequestError) as exc:
        parser.error(str(exc))


if __name__ == "__main__":
    main()
