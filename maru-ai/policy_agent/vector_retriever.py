"""
python -m policy_agent.vector_retriever --query "예술인은 어떤 서류를 제출해야 하나요?" --type documents --compare
"""

import argparse
from getpass import getpass

import httpx

from policy_agent.elastic_client import create_client
from policy_agent.embedding import DIMS, URL, embed
from policy_agent.index_schema import INDEX_NAME
from policy_agent.retriever import build_query, print_results, search_bm25

# 사용자 질문 임베딩
def embed_question(question):
    """공고문 벡터를 생성했던 Ollama 모델로 질문 한 문장만 변환한다."""
    if not question.strip():
        raise ValueError("검색어를 입력하세요.")
    try:
        with httpx.Client(base_url=URL, timeout=120, trust_env=False) as ollama:
            return embed(ollama, [question.strip()])[0]
    except httpx.HTTPStatusError as exc:
        raise RuntimeError(f"Ollama 임베딩 실패 · HTTP {exc.response.status_code}") from None
    except httpx.RequestError as exc:
        raise RuntimeError(f"Ollama 연결 실패 · SSH 터널과 {URL} 확인 · {exc}") from None

# kNN 검색 요청 생성
def build_knn_query(vector, *, pan_id=None, kind=None, top_k=5):
    """kNN 후보를 찾기 전에 공고 번호와 자료 유형을 제한한다."""
    if len(vector) != DIMS:
        raise ValueError(f"질문 벡터는 {DIMS}차원이어야 합니다.")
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

    knn = {
        "field": "embedding",
        "query_vector": vector,
        "k": top_k,
        "num_candidates": 100,
    }
    if filters:
        knn["filter"] = {"bool": {"filter": filters}}

    return {
        "size": top_k,
        "_source": {"excludes": ["embedding"]},
        "knn": knn,
    }


def search_knn(client, vector, *, pan_id=None, kind=None, top_k=5):
    """벡터 검색 결과를 기존 BM25 출력 함수와 같은 형식으로 반환한다."""
    body = build_knn_query(vector, pan_id=pan_id, kind=kind, top_k=top_k)
    response = client.post(f"/{INDEX_NAME}/_search", json=body, timeout=30)
    response.raise_for_status()
    result = response.json()
    if result["timed_out"] or result["_shards"]["failed"]:
        raise RuntimeError("벡터 검색이 끝나지 않았거나 일부 샤드에서 실패했습니다.")
    return [
        {"id": hit["_id"], "score": hit["_score"], **hit["_source"]}
        for hit in result["hits"]["hits"]
    ]


def main():
    parser = argparse.ArgumentParser(description="LH 공고의 BGE-M3 벡터 검색")
    parser.add_argument("--query", required=True, help="질문 한 문장")
    parser.add_argument("--pan-id", help="생략하면 전체 공고에서 검색")
    parser.add_argument("--type", dest="kind", choices=["eligibility", "documents"])
    parser.add_argument("--top-k", type=int, default=5)
    parser.add_argument("--compare", action="store_true", help="동일한 조건으로 BM25도 실행")
    args = parser.parse_args()
    options = dict(pan_id=args.pan_id, kind=args.kind, top_k=args.top_k)

    try:
        # 기존 검색기의 입력 검사를 통과한 질문만 Ollama에 보낸다.
        keyword_body = build_query(args.query, **options)
        vector = embed_question(args.query)
        print(f"질문 임베딩 완료 · {len(vector)}차원")

        with create_client(getpass("Elasticsearch 비밀번호 입력: ")) as client:
            if args.compare:
                print("\n=== BM25 키워드 검색 ===")
                print_results(search_bm25(client, keyword_body))
            print("\n=== kNN 벡터 검색 ===")
            print_results(search_knn(client, vector, **options))
    except httpx.HTTPStatusError as exc:
        status = exc.response.status_code
        hints = {
            400: "embedding 필드의 타입, 차원, 인덱싱 설정과 요청을 확인하세요.",
            401: "Elasticsearch 계정과 비밀번호를 확인하세요.",
            403: "인덱스 조회 권한을 확인하세요.",
            404: f"{INDEX_NAME} 인덱스를 확인하세요.",
        }
        parser.error(f"Elasticsearch HTTP {status} · {hints.get(status, '서버 응답을 확인하세요.')}")
    except (httpx.RequestError, OSError, ValueError, RuntimeError, KeyError) as exc:
        parser.error(str(exc))


if __name__ == "__main__":
    main()
