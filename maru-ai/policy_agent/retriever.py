"""
python -m policy_agent.retriever --query "예술활동증명서" --type documents
--preview를 붙이면 서버 연결 없이 Elasticsearch 요청 본문만 표시합니다.
"""

import argparse
import json
from getpass import getpass

import httpx

from policy_agent.elastic_client import create_client
from policy_agent.index_schema import INDEX_NAME

def build_query(query, *, pan_id=None, kind=None, top_k=5):
    """공고와 자료 유형은 정확히 일치해야 하며, 순위는 본문 검색으로 정한다."""
    query = query.strip()

    if not query:
        raise ValueError("검색어를 입력하세요.")
    if pan_id is not None and not pan_id.isdecimal():
        raise ValueError("공고 번호는 숫자로 입력하세요.")
    if kind not in (None, "eligibility", "documents"):
        raise ValueError("자료 유형은 eligibility 또는 documents입니다.")
    if not 1 <= top_k <= 20:
        raise ValueError("출력 개수는 1~20으로 입력하세요.")

    filters = []
    if pan_id:
            filters.append({"term": {"pan_id": pan_id}})
    if kind:
        filters.append({"term": {"type": kind}})

    # 인덱스에 설정된 nori 분석기를 사용한다. ^숫자는 필드별 가중치다.
    keyword = {
        "multi_match": {
            "query": query,
            "fields": ["quote^4", "document_name^3", "applicant_group^2",
                       "category", "condition"],
            "type": "best_fields",
            "tie_breaker": 0.2,
        }
    }
    return {
        "size": top_k,
        "_source": {"excludes": ["embedding"]},
        "query": {
            "bool": {
                "filter": filters,
                "must": [keyword],
                # 원문에 검색어가 같은 순서로 등장하면 추가 점수를 준다.
                "should": [{"match_phrase": {"quote": {"query": query, "boost": 2}}}],
            }
        },
    }

def search_bm25(client, body):
    """검색 결과를 점수와 출처가 포함된 목록으로 반환한다."""
    response = client.post(f"/{INDEX_NAME}/_search", json=body)
    response.raise_for_status()
    result = response.json()
    if result["timed_out"] or result["_shards"]["failed"]:
        raise RuntimeError("검색이 끝나지 않았거나 일부 샤드에서 실패했습니다.")

    return [
        {"id": hit["_id"], "score": hit["_score"], **hit["_source"]}
        for hit in result["hits"]["hits"]
    ]

def print_results(rows):
    if not rows:
        print("검색 결과가 없습니다. 검색어를 줄이거나 필터를 확인하세요.")
        return

    for rank, row in enumerate(rows, start=1):
        label = "제출 서류" if row["type"] == "documents" else "지원 조건"
        print(f"\n[{rank}] {label} · 검색 점수 {row['score']:.3f}")
        print(f"공고 {row['pan_id']} · {row['file_name']} · {row['page']}쪽")
        print("지원 대상", row.get("applicant_group") or "미확인")
        if row.get("document_name"):
            print("서류명", row["document_name"])
        print("원문", row["quote"])
        print("분석 상태", row["status"])
    print("\n자동 추출한 검색 근거입니다. 신청 전 공고 원문을 확인하세요.")

def main():
    parser = argparse.ArgumentParser(description="LH 공고 원문 키워드 검색")
    parser.add_argument("--query", required=True, help="검색할 한국어 키워드")
    parser.add_argument("--pan-id", help="생략하면 전체 공고에서 검색")
    parser.add_argument("--type", dest="kind", choices=["eligibility", "documents"])
    parser.add_argument("--top-k", type=int, default=5)
    parser.add_argument("--preview", action="store_true", help="요청 본문만 확인")
    args = parser.parse_args()
    options = dict(pan_id=args.pan_id, kind=args.kind, top_k=args.top_k)

    try:
        body = build_query(args.query, **options)
        if args.preview:
            print(json.dumps(body, ensure_ascii=False, indent=2))
            return
        
        with create_client(getpass("Elasticsearch 비밀번호 입력: ")) as client:
            rows = search_bm25(client, body)
        print_results(rows)  
    except httpx.HTTPStatusError as exc:
        status = exc.response.status_code
        hint = {401: "아이디와 비밀번호를 확인하세요.", 403: "인덱스 조회 권한을 확인하세요.",
                404: f"{INDEX_NAME} 인덱스가 있는지 확인하세요."}
        parser.error(f"Elasticsearch HTTP {status} · {hint.get(status, exc.response.text[:300])}")
    except (httpx.RequestError, OSError, ValueError, RuntimeError, KeyError) as exc:
        parser.error(str(exc))

if __name__ == "__main__":
    main()
  