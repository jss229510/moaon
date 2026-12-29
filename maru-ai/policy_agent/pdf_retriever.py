"""원문 인덱스 단독 검색. 로컬 공고 JSON과 기존 요건 인덱스를 읽지 않는다.

python -m policy_agent.pdf_retriever --pan-id 2015122300021185 --common
python -m policy_agent.pdf_retriever --pan-id 2015122300021185 --student
python -m policy_agent.pdf_retriever --pan-id 2015122300021185 --query "예술활동증명서"
"""
import argparse
import re
from getpass import getpass

import httpx

from app.orchestration.schema import redact_identifiers
from policy_agent.elastic_client import create_client
from policy_agent.embedding import URL, embed
from policy_agent.hybrid_retriever import fuse_rrf
from policy_agent.multi_query_retriever import CONDITIONS, DOCUMENTS
from policy_agent.pdf_index import INDEX, check_pan, check_index, doc_id


def hits(client, body, pan, section):
    response = client.post(f"/{INDEX}/_search", json=body, timeout=30)
    response.raise_for_status()
    data = response.json()
    if data["timed_out"] or data["_shards"]["failed"]:
        raise RuntimeError("원문 검색이 완료되지 않았습니다.")
    rows = []
    for hit in data["hits"]["hits"]:
        row = hit["_source"]
        if (row["pan_id"] != pan or (section and row["section"] != section)
                or hit["_id"] != doc_id(row)
                or row["end"] - row["start"] != len(row["quote"])):
            raise ValueError("공고 번호, 구간 또는 저장된 원문이 일치하지 않습니다.")
        rows.append({"id": hit["_id"], **row})
    return rows


def hybrid(client, pan, query, vector, section=None):
    check_pan(pan)
    filters = [{"term": {"pan_id": pan}}]
    if section:
        filters.append({"term": {"section": section}})
    scope = {"bool": {"filter": filters}}
    base = {"size": 12, "_source": {"excludes": ["embedding"]}}
    words = hits(client, {**base, "query": {"bool": {
        "filter": filters,
        "must": [{"match": {"quote": query}}],
        "should": [{"match_phrase": {"quote": {"query": query, "boost": 2}}}],
    }}}, pan, section)
    neighbors = hits(client, {**base, "knn": {
        "field": "embedding", "query_vector": vector, "filter": scope,
        "k": 12, "num_candidates": 100,
    }}, pan, section)
    return fuse_rrf(words, neighbors)


def vectors(texts):
    with httpx.Client(base_url=URL, timeout=120, trust_env=False) as ollama:
        return embed(ollama, texts)


def search_topics(client, pan, topics):
    """항목별 상위 후보에서만 근거를 찾는다. 로컬 원문 보완은 사용하지 않는다."""
    queries = [t.section + " " + t.query for t in topics]
    sources, missing = {}, []
    for topic, vector in zip(topics, vectors(queries), strict=True):
        ranked = hybrid(client, pan, topic.query, vector, topic.section)
        for rank, row in enumerate(ranked, 1):
            match = re.search(topic.pattern, row["quote"], re.S)
            if not match:
                continue
            # 겹치는 청크나 자산·자동차처럼 같은 원문에 해당하는 근거는 한 번만 반환한다.
            start, end = row["start"] + match.start(), row["start"] + match.end()
            key = (row["file_name"], row["page"], start, end)
            source = sources.setdefault(key, {
                "pan_id": pan, "file_name": row["file_name"], "page": row["page"],
                "start": start, "end": end, "quote": match[0], "ranks": {},
            })
            source["ranks"][topic.label] = rank
            break
        else:
            missing.append(topic.label)
    return list(sources.values()), missing


def main():
    parser = argparse.ArgumentParser(description="LH PDF 원문 Elasticsearch 검색")
    parser.add_argument("--pan-id", required=True)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--common", action="store_true", help="대학생 공통 서류 3개 항목 대조")
    mode.add_argument("--student", action="store_true", help="대학생 예제 10개 항목 대조")
    mode.add_argument("--query", help="자유 검색어로 원문 후보 확인")
    args = parser.parse_args()
    try:
        check_pan(args.pan_id)
        if args.query is not None:
            query = redact_identifiers(args.query.strip())
            if not 1 <= len(query) <= 500:
                parser.error("검색어는 1~500자여야 합니다.")
        with create_client(getpass("Elasticsearch 비밀번호 입력: ")) as client:
            check_index(client)
            print(f"{INDEX} · 공고 {args.pan_id} · 로컬 원문 보완 없음")
            if args.query is not None:
                rows = hybrid(client, args.pan_id, query, vectors([query])[0])
                if not rows:
                    print("검색 후보가 없습니다. 공고의 색인 여부를 확인하세요.")
                for i, row in enumerate(rows[:5], 1):
                    print(f"\n[{i}] {row['file_name']} · {row['page']}쪽 · {row['section']}")
                    print(row["quote"])
                return
            topics = DOCUMENTS[:3] if args.common else CONDITIONS + DOCUMENTS
            sources, missing = search_topics(client, args.pan_id, topics)
            print(f"선정한 항목 중 원문 검색 일치 {len(topics)-len(missing)}/{len(topics)}")
            for s in sources:
                labels = " / ".join(f"{k} (RRF {v}위)" for k, v in s["ranks"].items())
                print(f"[{s['page']}쪽] {labels}\n{' '.join(s['quote'].split())}")
            if missing:
                print("근거 미확인", ", ".join(missing))
            print("일부 원문을 대조한 결과입니다. 예외와 추가 서류는 공고를 확인하세요.")
    except httpx.HTTPStatusError as exc:
        parser.error(f"{exc.request.url.path} HTTP {exc.response.status_code}")
    except (OSError, ValueError, KeyError, TypeError, RuntimeError, httpx.RequestError) as exc:
        parser.error(str(exc))


if __name__ == "__main__":
    main()
