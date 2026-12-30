"""온통청년 주거 정책 검색. 기본 BM25 + kNN, --bm25-only는 Elasticsearch만 사용한다."""
import argparse
import hashlib
import json
import re
from getpass import getpass

import httpx

from app.orchestration.schema import redact_identifiers
from policy_agent import youth_embedding as ye
from policy_agent import youth_index as idx
from policy_agent.elastic_client import create_client
from policy_agent.hybrid_retriever import compact, fuse_rrf
from policy_agent.matching import PROVINCES
from policy_agent.region_scope import search_codes
from policy_agent.youth_chunker import FIELDS


KINDS = {field: (kind, label) for field, kind, label in FIELDS}
TYPES = sorted({kind for kind, _ in KINDS.values()})
# 선별 JSON의 zipCd 앞 두 자리. 12는 통합 권역이므로 구·군 구분은 5자리 코드를 사용한다.
REGIONS = {
    "서울": ("11",), "부산": ("26",), "대구": ("27",), "인천": ("28",),
    "광주": ("12", "29"), "전남": ("12", "46"), "전남광주통합특별시": ("12",),
    "대전": ("30",), "울산": ("31",), "세종": ("36",), "경기": ("41",),
    "강원": ("51", "42"), "충북": ("43",), "충남": ("44",), "전북": ("52", "45"),
    "경북": ("47",), "경남": ("48",), "제주": ("50",),
}
SOURCE = {"excludes": ["embedding", "vector_hash"]}


def region_codes(region):
    if region is None:
        return ()
    value = region.strip()
    if re.fullmatch(r"[0-9]{5}", value):
        return search_codes(value)
    if re.fullmatch(r"[0-9]{2}", value):
        return (value,)
    name = PROVINCES.get(value, value)
    if name not in REGIONS:
        raise ValueError("지역은 시도명 또는 2자리·5자리 지역 코드를 사용하세요.")
    return REGIONS[name]


def filters(policy_id, codes, kind):
    scope = [{"term": {"source": "youth"}}]
    if policy_id:
        scope.append({"term": {"policy_id": policy_id}})
    if kind:
        scope.append({"term": {"type": kind}})
    if codes:
        options = [{"term" if len(c) == 5 else "prefix": {"region_codes": c}} for c in codes]
        scope.append({"bool": {"should": options, "minimum_should_match": 1}})
    return scope


def hits(client, body, *, policies, codes, kind):
    response = client.post(f"/{idx.INDEX}/_search", json={**body, "_source": SOURCE}, timeout=30)
    response.raise_for_status()
    data = response.json()
    if data["timed_out"] or data["_shards"]["failed"]:
        raise RuntimeError("Elasticsearch 검색이 일부만 완료되었습니다.")
    rows = []
    for hit in data["hits"]["hits"]:
        row = hit["_source"]
        number, key = row["plcy_no"], row["policy_id"]
        quote, start = row["quote"], row["start"]
        digest = hashlib.sha256(quote.encode("utf-8")).hexdigest()
        expected = f"{key}:{row['field']}:{start}:{digest}"
        if (hit["_index"] != idx.INDEX or row["source"] != "youth"
                or not re.fullmatch(r"[0-9]+", number) or key != "youth-" + number
                or hit["_id"] != expected or row["chunk_id"] != expected
                or not quote.strip() or start < 0 or row["end"] != start + len(quote)
                or KINDS.get(row["field"]) != (row["type"], row["label"])
                or (policies and key not in policies) or (kind and row["type"] != kind)
                or (codes and not any(re.fullmatch("[0-9]{5}", c) and c.startswith(codes)
                                     for c in row["region_codes"]))):
            raise ValueError("검색 범위 또는 원문 근거가 일치하지 않습니다. youth_index --verify로 확인하세요.")
        rows.append({**row, "id": expected})
    return rows


def question_vector(client, query):
    try:
        with httpx.Client(base_url=ye.URL, timeout=120, trust_env=False) as ollama:
            digest = ye.model_digest(ollama)
            vector = ye.request_vectors(ollama, [query])[0]
    except httpx.HTTPError as exc:
        raise RuntimeError(f"Ollama {type(exc).__name__} · SSH 터널을 확인하거나 --bm25-only를 사용하세요.") from None
    idx.check_index(client, digest, write=False)
    return vector


def attach_periods(client, rows, codes):
    """검색한 정책번호에 한해 신청 기간 원문을 한 번에 조회한다. 사업 기간은 대체하지 않는다."""
    ids = sorted({r["policy_id"] for r in rows})
    if not ids:
        return
    scope = filters(None, codes, "period") + [{"terms": {"policy_id": ids}}]
    body = {"size": len(ids), "query": {"bool": {"filter": scope}}}
    periods = hits(client, body, policies=ids, codes=codes, kind="period")
    by_id = {r["policy_id"]: r for r in periods}
    for row in rows:
        period = by_id.get(row["policy_id"])
        row["application_period"] = period["quote"] if period else None
        row["period_chunk_id"] = period["id"] if period else None


def search(client, query, *, region=None, policy_id=None, kind=None, top_k=5, bm25_only=False, focus=""):
    """정책 탐색은 정책당 1건, 특정 정책을 선택하면 해당 정책의 여러 근거를 반환한다."""
    query = redact_identifiers(query.strip())
    if not 1 <= len(query) <= 500 or not 1 <= top_k <= 20:
        raise ValueError("질문은 1~500자, top-k는 1~20으로 입력하세요.")
    if kind is not None and kind not in TYPES:
        raise ValueError("지원하지 않는 근거 유형입니다.")
    if policy_id is not None:
        if not re.fullmatch(r"(?:youth-)?[0-9]+", policy_id):
            raise ValueError("정책번호는 숫자 또는 youth-숫자로 입력하세요.")
        policy_id = "youth-" + policy_id.removeprefix("youth-")
    codes = region_codes(region)
    terms = [compact(word) for word in redact_identifiers(focus).split()]
    scope = filters(policy_id, codes, kind)
    limits = dict(policies=[policy_id] if policy_id else [], codes=codes, kind=kind)
    size = max(40, top_k * 5)
    words = hits(client, {
        "size": size,
        "query": {"bool": {
            "filter": scope,
            "must": [{"multi_match": {"query": query, "fields": ["title^3", "label^2", "quote^2", "organization"]}}],
            "should": [{"match_phrase": {"title": {"query": query, "boost": 2}}}],
        }},
    }, **limits)
    neighbors = []
    if not bm25_only:
        vector = question_vector(client, query)
        neighbors = hits(client, {
            "size": size, "knn": {"field": "embedding", "query_vector": vector,
                                 "k": size, "num_candidates": size * 3, "filter": {"bool": {"filter": scope}}},
        }, **limits)
    selected, seen = [], set()
    for row in fuse_rrf(words, neighbors):
        if terms and not any(term in compact(row[field]) for field in ("title", "quote") for term in terms):
            continue
        key = row["id"] if policy_id else row["policy_id"]
        if key not in seen:
            selected.append(row)
            seen.add(key)
        if len(selected) == top_k:
            break
    attach_periods(client, selected, codes)
    return selected


def display(rows):
    if not rows:
        print("해당 조건에서 근거를 찾지 못했습니다. 정책 상세 페이지를 확인하세요.")
        return
    for i, row in enumerate(rows, 1):
        ranks = row["ranks"]
        print(f"\n[{i}] {row['title']} · {row['policy_id']} · {row['organization']}")
        print(f"순위 · BM25 {ranks.get('bm25', '-')} · kNN {ranks.get('knn', '-')} · RRF {row['score']:.6f}")
        print("신청 기간 원문", row["application_period"] or "미확인")
        print(f"[{row['label']} · {row['field']} · {row['start']}~{row['end']}]")
        print(row["quote"])
        if row["document_status"] in ("missing", "reference"):
            print("제출 서류 목록은 공식 자료에서 추가 확인하세요.")
        print(row["source_url"])
    print("\n검색 후보에는 마감된 정책도 포함됩니다. 신청 자격과 거주지 요건은 원문을 확인하세요.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--query", required=True)
    parser.add_argument("--region", help="예: 인천 또는 28237 · 생략하면 지역 제한 없음")
    parser.add_argument("--policy-id", help="예: 20260406005400212413 또는 youth-20260406005400212413")
    parser.add_argument("--type", dest="kind", choices=TYPES)
    parser.add_argument("--focus", default="", help="후보의 제목 또는 원문에 공백으로 구분한 단어 중 하나 이상 포함")
    parser.add_argument("--top-k", type=int, default=5)
    parser.add_argument("--bm25-only", action="store_true", help="벡터 검색 생략 · 학원 서버 연결 불필요")
    parser.add_argument("--json", action="store_true", help="검색 근거를 JSON으로 출력")
    args = parser.parse_args()
    try:
        codes = region_codes(args.region)
        with create_client(getpass("Elasticsearch 비밀번호 입력: ")) as client:
            rows = search(client, args.query, region=args.region, policy_id=args.policy_id,
                          kind=args.kind, top_k=args.top_k, bm25_only=args.bm25_only, focus=args.focus)
        if args.json:
            print(json.dumps(rows, ensure_ascii=False, indent=2))
        else:
            print("지역 코드 범위", ", ".join(codes) or "전체", "· 유형", args.kind or "전체")
            if "12" in codes:
                print("코드 12는 전남·광주 통합 권역입니다. 시군구는 5자리 코드로 지정하세요.")
            display(rows)
    except httpx.HTTPStatusError as exc:
        parser.error(f"Elasticsearch HTTP {exc.response.status_code} · 인증과 인덱스를 확인하세요.")
    except (httpx.RequestError, OSError, ValueError, RuntimeError, KeyError, TypeError) as exc:
        parser.error(str(exc))


if __name__ == "__main__":
    main()
