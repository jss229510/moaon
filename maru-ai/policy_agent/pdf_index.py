"""LH PDF 추출 원문 색인. 기본 실행은 로컬 미리보기, --write만 서버에 쓴다.

python -m policy_agent.pdf_index --pan-id 2015122300021185
python -m policy_agent.pdf_index --pan-id 2015122300021185 --write
python -m policy_agent.pdf_index --pan-id 2015122300021185 --verify
"""
import argparse
import hashlib
import json
import re
from getpass import getpass

import httpx

from policy_agent.chunker import BATCH
from policy_agent.elastic_client import create_client
from policy_agent.embedding import DIMS, MODEL, URL, embed


INDEX = "lh_pdf_chunks_v1"
SIZE, OVERLAP = 760, 230
FIELDS = {
    "pan_id": {"type": "keyword"},
    "file_name": {"type": "keyword"},
    "section": {"type": "keyword"},
    "page": {"type": "integer"},
    "start": {"type": "integer"},
    "end": {"type": "integer"},
    "quote": {"type": "text", "analyzer": "nori"},
    "embedding": {"type": "dense_vector", "dims": DIMS, "index": True, "similarity": "cosine"},
}
SCHEMA = {
    "settings": {"number_of_shards": 1, "number_of_replicas": 0},
    "mappings": {"dynamic": "strict", "_meta": {"model": MODEL}, "properties": FIELDS},
}


def check_pan(pan):
    if not re.fullmatch(r"[0-9]+", pan):
        raise ValueError("공고 번호는 숫자만 입력하세요.")


def blocks(pages):
    """쪽 번호와 해당 쪽의 정확한 문자 위치를 유지한다. 계층 제목은 다음 쪽에도 이어진다."""
    section = "본문"
    for page in pages:
        text = page["text"]
        if not isinstance(text, str) or not text.strip():
            raise ValueError(f"{page['page']}쪽에 추출 텍스트가 없습니다. 빈 쪽 또는 OCR 필요 여부를 확인하세요.")
        begin = offset = 0
        for line in text.splitlines(keepends=True):
            heading = re.match(r"^\s*\d+\s*-\s*\d+\s*[.．]\s*(.+)", line)
            name = re.sub(r"\s+", "", line)
            new = section
            if heading:
                new = "대학생 계층" if re.sub(r"\s+", "", heading[1]) == "대학생계층" else "본문"
            elif name.startswith("■공통제출서류"):
                new = "공통 제출서류"
            elif name.startswith("■공급대상자별추가제출서류"):
                new = "공급대상자별 추가 제출서류"
            elif name.startswith("■") and section.endswith("제출서류"):
                new = "본문"
            elif re.match(r"^\s*\d+\s*[.．]\s+[가-힣]", line):
                new = "본문"
            if new != section:
                if offset > begin:
                    yield page, begin, offset, section
                begin, section = offset, new
            offset += len(line)
        yield page, begin, len(text), section


def chunks(pan, data):
    check_pan(pan)
    if str(data["pan_id"]) != pan or not data["file_name"]:
        raise ValueError("파일의 공고 번호와 PDF 이름을 확인하세요.")
    pages = data["pages"]
    if not pages or [p["page"] for p in pages] != list(range(1, data["page_count"] + 1)):
        raise ValueError("쪽 번호 누락·중복 또는 순서 오류가 있습니다.")
    for page, start, stop, section in blocks(pages):
        text = page["text"]
        while start < stop:
            end = min(start + SIZE, stop)
            if end < stop:
                # 너무 짧은 조각을 피하면서 표의 줄 경계를 우선한다.
                br = text.rfind("\n", start + SIZE * 2 // 3, end)
                if br >= 0:
                    end = br + 1
            quote = text[start:end]
            if quote.strip():
                yield dict(pan_id=pan, file_name=data["file_name"], page=page["page"],
                           start=start, end=end, section=section, quote=quote)
            if end == stop:
                break
            start = end - OVERLAP


def doc_id(row):
    # 본문이나 경계가 달라지면 기존 문서와 구분한다.
    raw = json.dumps([MODEL, row], ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(raw.encode()).hexdigest()


def load_chunks(pan):
    check_pan(pan)
    path = BATCH.parent / "processed" / "lh" / f"{pan}_text.json"
    data = json.loads(path.read_text(encoding="utf-8-sig"))
    docs = {doc_id(row): row for row in chunks(pan, data)}
    print(f"{pan} · {data['page_count']}쪽 · 원문 청크 {len(docs)}개 · {INDEX}")
    return docs


def check_index(client, *, create=False):
    resp = client.get(f"/{INDEX}/_mapping")
    if resp.status_code == 404 and create:
        created = client.put(f"/{INDEX}", json=SCHEMA, timeout=60)
        created.raise_for_status()
        resp = client.get(f"/{INDEX}/_mapping")
    if resp.status_code == 404:
        raise ValueError(f"{INDEX} 인덱스가 없습니다. pdf_index에서 --write를 먼저 실행하세요.")
    resp.raise_for_status()
    mapping = resp.json()[INDEX]["mappings"]
    if mapping.get("_meta", {}).get("model") != MODEL:
        raise ValueError("기존 원문 인덱스의 임베딩 모델이 다릅니다.")
    for field, spec in FIELDS.items():
        actual = mapping["properties"].get(field, {})
        if field == "embedding":
            actual = {"index": True, "similarity": "cosine", **actual}
        if any(actual.get(k) != v for k, v in spec.items()):
            raise ValueError(f"기존 인덱스의 {field} 매핑을 확인하세요.")


def count(client, query):
    resp = client.post(f"/{INDEX}/_count", json={"query": query})
    resp.raise_for_status()
    body = resp.json()
    if body["_shards"]["failed"]:
        raise RuntimeError("일부 샤드의 문서 수 조회 실패")
    return body["count"]


def inventory(client, pan, docs):
    scope = {"term": {"pan_id": pan}}
    total = count(client, scope)
    matched = count(client, {"bool": {"filter": [scope, {"ids": {"values": list(docs)}}]}})
    if total != matched:
        raise ValueError("다른 버전의 원문이 있습니다. 자동 덮어쓰기·삭제를 중단했습니다.")
    return matched


def write_batch(client, entries, vectors):
    lines = []
    for (key, row), vector in zip(entries, vectors, strict=True):
        lines.append(json.dumps({"create": {"_id": key}}))
        lines.append(json.dumps({**row, "embedding": vector}, ensure_ascii=False, allow_nan=False))
    resp = client.post(f"/{INDEX}/_bulk", params={"refresh": "wait_for"},
                       headers={"Content-Type": "application/x-ndjson"},
                       content=("\n".join(lines) + "\n").encode(), timeout=120)
    resp.raise_for_status()
    result = resp.json()
    items = [item["create"] for item in result["items"]]
    failed = [item for item in items if item["status"] != 201]
    if result["errors"] or failed or len(items) != len(entries):
        detail = failed[0].get("error", {}).get("type") if failed else "응답 개수 확인 필요"
        raise RuntimeError(f"원문 일괄 저장 실패 · {detail} · 상태 확인 후 재실행하세요.")


def write_missing(client, docs):
    # 중단 후 재실행 시 서버에 이미 있는 ID는 임베딩도 다시 계산하지 않는다.
    keys = list(docs)
    with httpx.Client(base_url=URL, timeout=180, trust_env=False) as ollama:
        for offset in range(0, len(keys), 16):
            batch = keys[offset:offset + 16]
            resp = client.post(f"/{INDEX}/_mget", params={"_source": "false"}, json={"ids": batch})
            resp.raise_for_status()
            results = resp.json()["docs"]
            if [r["_id"] for r in results] != batch or any("error" in r for r in results):
                raise RuntimeError("서버의 기존 문서 ID를 확인할 수 없습니다.")
            todo = [(r["_id"], docs[r["_id"]]) for r in results if not r["found"]]
            if todo:
                texts = [row["section"] + "\n" + row["quote"] for _, row in todo]
                write_batch(client, todo, embed(ollama, texts))
            print(f"{offset + len(batch)}/{len(keys)} · 신규 {len(todo)}개", flush=True)


def index_notice(client, pan, docs, *, write=False):
    if not docs or any(r["pan_id"] != pan or doc_id(r) != k for k, r in docs.items()):
        raise ValueError("빈 청크 또는 잘못된 공고·문서 ID입니다.")
    check_index(client, create=write)
    matched = inventory(client, pan, docs)
    if write and matched < len(docs):
        write_missing(client, docs)
        matched = inventory(client, pan, docs)
    if matched != len(docs):
        raise RuntimeError(f"색인 미완료 · {matched}/{len(docs)}")
    print(f"서버 문서 수와 ID 검증 성공 · {matched}/{len(docs)}")


def main():
    parser = argparse.ArgumentParser(description="LH PDF 원문 청킹 및 별도 인덱스 저장")
    parser.add_argument("--pan-id", required=True)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--write", action="store_true", help="원문 인덱스 생성, 누락분 임베딩·저장, 검증")
    mode.add_argument("--verify", action="store_true", help="서버의 문서 수 및 ID만 확인")
    args = parser.parse_args()
    try:
        docs = load_chunks(args.pan_id)
        if not (args.write or args.verify):
            for row in docs.values():
                if row["section"] == "공통 제출서류":
                    print(f"{row['page']}쪽 · {row['start']}~{row['end']} · 공통 제출서류")
            print("미리보기 완료 · 파일 및 서버 변경 없음")
            return
        with create_client(getpass("Elasticsearch 비밀번호 입력: ")) as client:
            index_notice(client, args.pan_id, docs, write=args.write)
    except httpx.HTTPStatusError as exc:
        parser.error(f"{exc.request.url.path} HTTP {exc.response.status_code}")
    except (OSError, ValueError, KeyError, TypeError, RuntimeError, httpx.RequestError) as exc:
        parser.error(str(exc))


if __name__ == "__main__":
    main()
