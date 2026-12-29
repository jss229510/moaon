"""온통청년 정책 검색 인덱스. 기본은 로컬 확인, --write는 생성·추가, --verify는 조회만 한다."""
import argparse
import json
from getpass import getpass

import httpx

from policy_agent import youth_chunker as yc
from policy_agent import youth_embedding as ye
from policy_agent.elastic_client import create_client


INDEX = "youth_policy_chunks_v1"
BATCH_SIZE = 100
FIELDS = {
    **{name: {"type": "keyword"} for name in (
        "source", "policy_id", "plcy_no", "source_url", "updated_at", "region_codes",
        "age_min_raw", "age_max_raw", "age_limit_raw", "document_status", "chunk_id",
        "type", "field", "vector_hash",
    )},
    **{name: {"type": "text", "analyzer": "nori"}
       for name in ("title", "organization", "label", "quote")},
    "start": {"type": "integer"},
    "end": {"type": "integer"},
    "embedding": {
        "type": "dense_vector", "dims": ye.DIMS, "index": True, "similarity": "cosine",
    },
}


def schema(digest):
    return {
        "settings": {"number_of_shards": 1, "number_of_replicas": 0},
        "mappings": {
            "dynamic": "strict",
            "_meta": {"model": ye.MODEL, "model_digest": digest},
            "properties": FIELDS,
        },
    }


def load_documents():
    """원문 → 청크 → 임베딩을 모두 대조한 뒤에만 서버에 연결한다."""
    data = yc.read(ye.OUTPUT)
    ye.verify(data, ye.load_chunks())
    docs = {}
    for row in data["records"]:
        chunk, vector = row["chunk"], row["embedding"]
        key = chunk["chunk_id"]
        if key in docs or len(key.encode()) > 512:
            raise ValueError("중복되거나 너무 긴 청크 ID입니다.")
        doc = {**chunk, "embedding": vector, "vector_hash": ye.fingerprint(vector)}
        if doc.keys() != FIELDS.keys() or doc["source"] != "youth":
            raise ValueError(f"{key} · 온통청년 문서 필드를 확인하세요.")
        docs[key] = doc
    return data["model_digest"], docs


def check_index(client, digest, write):
    path = f"/{INDEX}"
    response = client.get(path + "/_mapping")
    if response.status_code == 404:
        if not write:
            raise ValueError(f"{INDEX}가 없습니다. --write로 먼저 생성하세요.")
        client.put(path, json=schema(digest), timeout=60).raise_for_status()
        response = client.get(path + "/_mapping")
    response.raise_for_status()
    mapping = response.json()[INDEX]["mappings"]
    if mapping.get("dynamic") != "strict" or mapping.get("_meta") != schema(digest)["mappings"]["_meta"]:
        raise ValueError("기존 인덱스의 모델 버전 또는 매핑 설정이 다릅니다.")
    for name, expected in FIELDS.items():
        actual = mapping.get("properties", {}).get(name, {})
        if name == "embedding":
            actual = {"index": True, "similarity": "cosine", **actual}
        if any(actual.get(k) != v for k, v in expected.items()):
            raise ValueError(f"기존 인덱스의 {name} 필드 설정이 다릅니다.")


def count(client, query):
    response = client.post(f"/{INDEX}/_count", json={"query": query}, timeout=30)
    response.raise_for_status()
    body = response.json()
    if body["_shards"]["failed"]:
        raise RuntimeError("일부 샤드에서 문서 수를 확인하지 못했습니다.")
    return body["count"]


def batches(keys):
    for start in range(0, len(keys), BATCH_SIZE):
        yield keys[start:start + BATCH_SIZE]


def missing_ids(client, docs):
    """서버의 원문·메타데이터·저장 당시 벡터 해시를 비교하고, 누락된 ID만 돌려준다."""
    total = count(client, {"match_all": {}})
    if total == 0:
        return list(docs)
    missing = []
    for batch in batches(list(docs)):
        response = client.post(
            f"/{INDEX}/_mget", params={"_source_excludes": "embedding"},
            json={"ids": batch}, timeout=30,
        )
        response.raise_for_status()
        rows = response.json()["docs"]
        if [r.get("_id") for r in rows] != batch:
            raise RuntimeError("Elasticsearch 청크 ID 응답이 일치하지 않습니다.")
        for row in rows:
            key = row["_id"]
            if "error" in row or "found" not in row:
                raise RuntimeError(f"{key} · 문서 조회 실패")
            if not row["found"]:
                missing.append(key)
                continue
            expected = {k: v for k, v in docs[key].items() if k != "embedding"}
            if row.get("_source") != expected:
                raise ValueError(f"{key} · 기존 문서 내용이 다릅니다. 덮어쓰기를 중단했습니다.")
    if total != len(docs) - len(missing):
        raise ValueError("다른 버전의 문서가 있거나 서버 건수가 바뀌었습니다. 삭제 없이 중단합니다.")
    if count(client, {"exists": {"field": "embedding"}}) != total:
        raise ValueError("서버에 벡터 없는 문서가 있습니다.")
    return missing


def create_batch(client, keys, docs):
    lines = []
    for key in keys:
        lines.append(json.dumps({"create": {"_id": key}}))
        lines.append(json.dumps(docs[key], ensure_ascii=False, allow_nan=False))
    response = client.post(
        f"/{INDEX}/_bulk", headers={"Content-Type": "application/x-ndjson"},
        content=("\n".join(lines) + "\n").encode("utf-8"), timeout=120,
    )
    response.raise_for_status()
    body = response.json()
    items = [entry["create"] for entry in body["items"]]
    if [item.get("_id") for item in items] != keys:
        raise RuntimeError("일괄 저장 응답에 누락되거나 다른 ID가 있습니다.")
    for item in items:
        if item["status"] != 201:
            reason = item.get("error", {}).get("type", "저장 실패")
            raise RuntimeError(f"{item['_id']} · HTTP {item['status']} · {reason}")
    if body["errors"]:
        raise RuntimeError("일괄 저장 결과에 오류가 있습니다.")


def refresh(client):
    response = client.post(f"/{INDEX}/_refresh", timeout=60)
    response.raise_for_status()
    if response.json()["_shards"]["failed"]:
        raise RuntimeError("색인 갱신 실패 · 서버 상태를 확인하세요.")


def index_documents(client, digest, docs, *, write=False):
    if not docs:
        raise ValueError("색인할 문서가 없습니다.")
    check_index(client, digest, write)
    if write:
        refresh(client)  # 직전에 응답이 끊겼어도 저장된 문서를 먼저 확인
    missing = missing_ids(client, docs)
    existing = len(docs) - len(missing)
    print(f"서버 일치 {existing:,}개 · 누락 {len(missing):,}개")
    if write and missing:
        done = existing
        for batch in batches(missing):
            create_batch(client, batch, docs)
            done += len(batch)
            print(f"{done:,}/{len(docs):,} · 신규 {len(batch)}개", flush=True)
        refresh(client)
        missing = missing_ids(client, docs)
    if missing:
        raise RuntimeError(f"색인 미완료 · {len(missing):,}개 누락 · --write로 이어서 저장하세요.")
    print(f"서버 검증 완료 · {INDEX} · {len(docs):,}개")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--write", action="store_true", help="전용 인덱스 생성, 누락분 추가 및 검증")
    mode.add_argument("--verify", action="store_true", help="기존 인덱스 조회 및 대조")
    args = parser.parse_args()
    try:
        digest, docs = load_documents()
        policies = {doc["policy_id"] for doc in docs.values()}
        print(f"{INDEX} · 정책 {len(policies):,}건 · 검색 문서 {len(docs):,}개")
        print(f"{ye.MODEL} · {ye.DIMS}차원 · 필드 {len(FIELDS)}개")
        if not (args.write or args.verify):
            print("로컬 검증 완료 · Elasticsearch 호출 없음")
            return
        with create_client(getpass("Elasticsearch 비밀번호 입력: ")) as client:
            index_documents(client, digest, docs, write=args.write)
    except httpx.HTTPStatusError as exc:
        try:
            detail = exc.response.json()["error"]["reason"][:220]
        except (ValueError, KeyError, TypeError):
            detail = "Elasticsearch 응답과 인증 정보를 확인하세요."
        parser.error(f"{exc.request.url.path} HTTP {exc.response.status_code} · {detail}")
    except httpx.RequestError as exc:
        parser.error(f"Elasticsearch {type(exc).__name__} · 연결 복구 후 같은 명령을 실행하세요.")
    except (OSError, ValueError, RuntimeError, TypeError, KeyError) as exc:
        parser.error(str(exc))


if __name__ == "__main__":
    main()
