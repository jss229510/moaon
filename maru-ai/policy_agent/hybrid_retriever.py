"""
기본 모드는 동일 질문에 대한 BM25와 kNN 순위를 Python에서 RRF로 합친다.
--focus "휴학 복학"을 주면 BM25는 지정한 핵심어로, kNN은 원래 질문으로 검색한다.
이 모드에서는 합쳐진 후보 중 핵심어 하나 이상이 인용문에 직접 등장하는 근거만 표시한다.
"""

import argparse
from getpass import getpass
from unicodedata import normalize

import httpx

from policy_agent.elastic_client import create_client
from policy_agent.retriever import build_query, search_bm25
from policy_agent.vector_retriever import embed_question, search_knn


def fuse_rrf(bm25, knn, rank_constant=60):
    """Elasticsearch의 문서 _id로 근거를 식별한다. 서로 다른 점수 척도는 섞지 않는다."""
    merged = {}
    for method, hits in (("bm25", bm25), ("knn", knn)):
        for rank, hit in enumerate(hits, start=1):
            key = hit["id"]
            if key not in merged:
                merged[key] = {**hit, "score": 0.0, "ranks": {}}
            row = merged[key]
            if method in row["ranks"]:
                continue
            row["ranks"][method] = rank
            row["score"] += 1 / (rank_constant + rank)

    return sorted(merged.values(), key=lambda row: (-row["score"], row["id"]))


def compact(text):
    return "".join(normalize("NFKC", text).casefold().split())


def select_evidence(ranked, focus, top_k):
    """핵심어는 공백으로 구분한다. AI 요약이나 대상명에만 등장한 경우는 제외한다."""
    terms = [compact(word) for word in focus.split()]
    if terms:
        ranked = [
            row for row in ranked
            if any(term in compact(row["quote"]) for term in terms)
        ]
    return ranked[:top_k]


def search_hybrid(client, query, *, pan_id=None, kind=None, top_k=5, window=20, focus=""):
    """두 검색기에 같은 공고·유형 필터를 전달하고, 합친 뒤 최종 개수를 제한한다."""
    if not 1 <= top_k <= window <= 20:
        raise ValueError("1 <= top-k <= window <= 20 범위로 입력하세요.")
    if not query.strip():
        raise ValueError("질문을 입력하세요.")
    options = dict(pan_id=pan_id, kind=kind, top_k=window)
    keyword_body = build_query(focus.strip() or query, **options)
    bm25 = search_bm25(client, keyword_body)
    vector = embed_question(query)
    knn = search_knn(client, vector, **options)
    return select_evidence(fuse_rrf(bm25, knn), focus, top_k)


def print_evidence(rows):
    if not rows:
        print("후보에서 일치하는 원문 근거를 찾지 못했습니다. 공고 원문을 확인하세요.")
        return
    for i, row in enumerate(rows, start=1):
        ranks = row["ranks"]
        print(f"\n[{i}] RRF {row['score']:.6f} · BM25 {ranks.get('bm25', '-')} "
              f"· kNN {ranks.get('knn', '-')}")
        print(f"공고 {row['pan_id']} · {row['file_name']} · {row['page']}쪽")
        print("지원 대상", row.get("applicant_group") or "미확인")
        if row.get("document_name"):
            print("서류명", row["document_name"])
        print("원문", row["quote"])
        print("분석 상태", row["status"])
    print("\n숫자는 검색 순위이며 -는 해당 후보 목록에 없다는 뜻입니다.")
    print("검색 결과만으로 자격을 판정할 수 없습니다. 공고 원문을 확인하세요.")


def main():
    parser = argparse.ArgumentParser(description="LH 공고 BM25 + kNN 하이브리드 검색")
    parser.add_argument("--query", required=True, help="Ollama에 전달할 질문")
    parser.add_argument("--pan-id", help="생략하면 모든 공고에서 검색")
    parser.add_argument("--type", dest="kind", choices=["eligibility", "documents"])
    parser.add_argument("--top-k", type=int, default=5, help="최종 표시 개수")
    parser.add_argument("--window", type=int, default=20, help="검색 방식별 후보 개수")
    parser.add_argument("--focus", default="", help='예: "휴학 복학" (인용문에 하나 이상 포함)')
    args = parser.parse_args()

    try:
        with create_client(getpass("Elasticsearch 비밀번호 입력: ")) as client:
            rows = search_hybrid(
                client, args.query, pan_id=args.pan_id, kind=args.kind,
                top_k=args.top_k, window=args.window, focus=args.focus,
            )
        print_evidence(rows)
    except httpx.HTTPStatusError as exc:
        parser.error(f"Elasticsearch HTTP {exc.response.status_code} · 인증과 인덱스 설정을 확인하세요.")
    except (httpx.RequestError, OSError, ValueError, RuntimeError, KeyError) as exc:
        parser.error(str(exc))


if __name__ == "__main__":
    main()
