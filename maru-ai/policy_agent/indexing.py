"""
python -m policy_agent.indexing --pan-id 2015122300021142
기본은 파일 검증입니다. --write는 저장 후 검증, --verify는 서버 조회만 합니다.
"""

import argparse
import hashlib
import json
import math
from getpass import getpass

import httpx

from policy_agent.chunker import BATCH
from policy_agent.elastic_client import create_client
from policy_agent.embedding import DIMS, MODEL
from policy_agent.index_schema import INDEX_NAME, INDEX_SCHEMA


def document_id(chunk):
    """하나의 item_id에 속한 여러 근거를 서로 구분한다."""
    key = [chunk[k] for k in ("pan_id", "file_id", "item_id", "page", "quote")]
    raw = json.dumps(key, ensure_ascii=False, separators=(",", ":"))
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


def load_documents(pan):
    """쓰기 전에 청크와 임베딩이 서로 맞는지 전체를 확인한다."""
    source = BATCH / "chunks" / f"{pan}_chunks.json"
    path = BATCH / "embeddings" / f"{pan}_bge-m3.json"
    chunks = json.loads(source.read_text(encoding="utf-8-sig"))
    data = json.loads(path.read_text(encoding="utf-8-sig"))
    if data["model"] != MODEL or data["dimensions"] != DIMS:
        raise ValueError("임베딩 모델 또는 차원이 현재 설정과 다릅니다.")
    if not chunks or len(data["records"]) != len(chunks):
        raise ValueError("청크와 임베딩의 개수를 확인하세요.")

    fields = INDEX_SCHEMA["mappings"]["properties"]
    docs = {}
    for n, row in enumerate(data["records"], start=1):
        chunk, vector = row["chunk"], row["embedding"]
        if chunk["pan_id"] != pan or chunk != chunks[n - 1]:
            raise ValueError(f"{n}번째 문서가 원본 청크와 다릅니다.")
        if len(vector) != DIMS or not all(map(math.isfinite, vector)) or not any(vector):
            raise ValueError(f"{n}번째 벡터의 차원 또는 값이 잘못됐습니다.")

        # 동적 필드를 허용하지 않으므로 chunk 안의 필드들을 최상위에 둔다.
        doc = {**chunk, "embedding": vector}
        if doc.keys() != fields.keys():
            raise ValueError(f"{n}번째 문서의 필드가 index_schema.py와 다릅니다.")
        key = document_id(chunk)
        if key in docs:
            raise ValueError(f"{n}번째 문서의 근거가 중복됩니다.")
        docs[key] = doc
    return docs


def check_mapping(client):
    response = client.get(f"/{INDEX_NAME}/_mapping")
    response.raise_for_status()
    fields = response.json()[INDEX_NAME]["mappings"]["properties"]
    for name, spec in INDEX_SCHEMA["mappings"]["properties"].items():
        if fields.get(name, {}).get("type") != spec["type"]:
            raise ValueError(f"서버 매핑에서 {name} 필드를 확인하세요.")
    vector = fields["embedding"]
    if (vector.get("dims") != DIMS or not vector.get("index", True)
            or vector.get("similarity", "cosine") != "cosine"):
        raise ValueError("서버의 벡터 차원, 색인 설정, 유사도를 확인하세요.")


def write_documents(client, docs):
    """최대 50건씩 저장한다. 같은 입력으로 재실행하면 같은 ID에 갱신된다."""
    entries = list(docs.items())
    for offset in range(0, len(entries), 50):
        batch = entries[offset:offset + 50]
        lines = []
        for key, doc in batch:
            lines.append(json.dumps({"index": {"_id": key}}))
            lines.append(json.dumps(doc, ensure_ascii=False, allow_nan=False))
        response = client.post(
            f"/{INDEX_NAME}/_bulk",
            params={"refresh": "wait_for"},
            headers={"Content-Type": "application/x-ndjson"},
            content=("\n".join(lines) + "\n").encode("utf-8"),
            timeout=120,
        )
        response.raise_for_status()
        result = response.json()
        # Bulk API는 HTTP 200 응답에도 개별 실패가 포함될 수 있다.
        items = [item["index"] for item in result["items"]]
        if len(items) != len(batch):
            raise ValueError("Bulk 응답 개수와 전송 개수가 다릅니다.")
        failed = [item for item in items if item["status"] not in (200, 201)]
        if result["errors"] or failed:
            first = failed[0] if failed else {}
            raise ValueError(f"부분 저장 실패 {len(failed)}건 · {first.get('error')}")
        print(f"{offset + len(batch)}/{len(entries)} 저장 완료", flush=True)


def verify(client, pan, docs):
    """해당 공고의 문서 수와 이번 파일의 ID 일치 건수를 각각 확인한다."""
    def count(query):
        response = client.post(f"/{INDEX_NAME}/_count", json={"query": query})
        response.raise_for_status()
        body = response.json()
        if body["_shards"]["failed"]:
            raise ValueError("일부 샤드에서 조회에 실패했습니다.")
        return body["count"]

    scope = {"term": {"pan_id": pan}}
    total = count(scope)
    matched = count({"bool": {"filter": [scope, {"ids": {"values": list(docs)}}]}})
    print(f"공고 {pan} · 서버 {total}건 · ID 일치 {matched}/{len(docs)}건")
    if total != len(docs) or matched != len(docs):
        raise ValueError("누락 또는 이전 버전의 문서가 있는지 확인하세요. 자동 삭제하지 않습니다.")
    print("문서 수와 ID 검증 성공")


def main():
    parser = argparse.ArgumentParser(description="LH 공고 1건의 검색 문서 색인")
    parser.add_argument("--pan-id", required=True)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--write", action="store_true", help="저장 후 문서 수와 ID 확인")
    mode.add_argument("--verify", action="store_true", help="저장 없이 서버 문서 수와 ID 확인")
    args = parser.parse_args()
    if not args.pan_id.isdecimal():
        parser.error("공고 번호를 숫자로 입력하세요.")

    try:
        docs = load_documents(args.pan_id)
        print(f"파일 검증 성공 · {len(docs)}건 · {DIMS}차원 · {INDEX_NAME}")
        if not (args.write or args.verify):
            print("미리보기 완료 · Elasticsearch에 연결하거나 저장하지 않았습니다.")
            return
        with create_client(getpass("Elasticsearch 비밀번호 입력: ")) as client:
            check_mapping(client)
            if args.write:
                write_documents(client, docs)
            verify(client, args.pan_id, docs)
    except httpx.HTTPStatusError as error:
        parser.error(f"Elasticsearch HTTP {error.response.status_code} · {error.response.text[:500]}")
    except (httpx.RequestError, OSError, ValueError, KeyError, TypeError) as error:
        parser.error(str(error))


if __name__ == "__main__":
    main()
