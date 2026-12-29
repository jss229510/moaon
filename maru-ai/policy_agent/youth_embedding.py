"""온통청년 검색 문서 임베딩. 기본 3건 테스트, --save 전체 저장, --verify 로컬 검증."""
import argparse
import hashlib
import json
import math
import re
import time
from pathlib import Path

import httpx

from policy_agent import youth_chunker as yc
from policy_agent.embedding import DIMS, MODEL, URL, embed


OUTPUT = yc.YOUTH / "embeddings/youth_bge-m3.json"
CACHE = Path(__file__).resolve().parents[2] / "output/youth_rag/embedding_cache"
BATCH_SIZE = 16


def load_chunks():
    chunks = yc.read(yc.OUTPUT)
    if chunks != yc.convert(yc.read(yc.SOURCE)):
        raise ValueError("선별 원문과 청크 불일치 · youth_chunker --save 후 다시 실행하세요.")
    return chunks


def fingerprint(value):
    raw = json.dumps(value, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


def model_digest(client):
    response = client.get("/api/tags", timeout=15)
    response.raise_for_status()
    for model in response.json()["models"]:
        if model.get("name") == MODEL and re.fullmatch("[a-f0-9]{64}", model.get("digest") or ""):
            return model["digest"]
    raise ValueError(f"{MODEL} 모델 정보를 확인할 수 없습니다. 학원 SSH 터널을 확인하세요.")


def check_vector(vector):
    if (not isinstance(vector, list) or len(vector) != DIMS or not any(vector)
            or any(type(x) not in (int, float) or not math.isfinite(x) for x in vector)):
        raise ValueError(f"유효한 {DIMS}차원 벡터가 필요합니다.")


def request_vectors(client, texts):
    for attempt in range(3):
        try:
            vectors = embed(client, texts)
            for vector in vectors:
                check_vector(vector)
            return vectors
        except (httpx.TransportError, httpx.HTTPStatusError) as exc:
            if isinstance(exc, httpx.HTTPStatusError) and exc.response.status_code not in (
                408, 429, 500, 502, 503, 504
            ):
                raise
            if attempt == 2:
                raise
            wait = 2 ** (attempt + 1)
            print(f"{type(exc).__name__} · {wait}초 뒤 재시도 {attempt + 1}/2", flush=True)
            time.sleep(wait)


def batch_vectors(client, texts, digest, cache):
    # 정책번호가 같아도 기관, 제목, 인용문 또는 모델 버전이 달라지면 새로 계산한다.
    key = fingerprint([MODEL, digest, DIMS, texts])
    path = cache / f"{key}.json"
    if path.is_file():
        try:
            saved = yc.read(path)
            vectors = saved["vectors"]
            if (len(vectors) != len(texts)
                    or saved["checksum"] != fingerprint([key, vectors])):
                raise ValueError("배치 검증 실패")
            for vector in vectors:
                check_vector(vector)
            return vectors, True
        except (ValueError, KeyError, TypeError):
            print("저장된 배치가 손상되어 해당 묶음만 다시 계산합니다.")
    vectors = request_vectors(client, texts)
    yc.save(path, {"checksum": fingerprint([key, vectors]), "vectors": vectors})
    return vectors, False


def build(client, chunks, cache):
    digest = model_digest(client)
    # 같은 입력은 한 번만 요청하고 원래 청크의 순서와 정책번호는 그대로 유지한다.
    texts = list(dict.fromkeys(yc.make_text(c) for c in chunks))
    by_text = {}
    reused = 0
    for start in range(0, len(texts), BATCH_SIZE):
        batch = texts[start:start + BATCH_SIZE]
        vectors, cached = batch_vectors(client, batch, digest, cache)
        by_text.update(zip(batch, vectors, strict=True))
        reused += len(batch) if cached else 0
        print(f"입력 {len(by_text):,}/{len(texts):,} 완료 · 캐시 재사용 {reused:,}개", flush=True)
    if model_digest(client) != digest:
        raise ValueError("처리 중 모델 버전이 바뀌었습니다. 버전을 확인하고 다시 실행하세요.")
    records = [{"chunk": c, "embedding": by_text[yc.make_text(c)]} for c in chunks]
    return {
        "model": MODEL, "model_digest": digest, "dimensions": DIMS,
        "checksum": fingerprint([digest, records]), "records": records,
    }


def verify(data, chunks):
    if (not isinstance(data, dict) or data.get("model") != MODEL
            or data.get("dimensions") != DIMS
            or not re.fullmatch("[a-f0-9]{64}", data.get("model_digest") or "")):
        raise ValueError("모델 정보 또는 벡터 차원이 다릅니다.")
    records = data.get("records")
    if not isinstance(records, list) or not records or len(records) != len(chunks):
        raise ValueError("청크와 임베딩 결과 개수가 다릅니다.")
    for i, (row, chunk) in enumerate(zip(records, chunks, strict=True), 1):
        if not isinstance(row, dict) or row.get("chunk") != chunk:
            raise ValueError(f"{i}번째 정책 청크 불일치")
        check_vector(row.get("embedding"))
    if data.get("checksum") != fingerprint([data["model_digest"], records]):
        raise ValueError("벡터 파일 내용이 변경되었습니다. --save로 다시 생성하세요.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--save", action="store_true", help="전체 임베딩 · 완료한 묶음 재사용")
    mode.add_argument("--verify", action="store_true", help="저장된 파일과 청크 대조 · 서버 호출 없음")
    args = parser.parse_args()
    try:
        chunks = load_chunks()
        print(f"검색 문서 {len(chunks):,}개 · 고유 입력 {len(set(map(yc.make_text, chunks))):,}개")
        if args.verify:
            verify(yc.read(OUTPUT), chunks)
            print(f"검증 완료 · {len(chunks):,}개 · {MODEL} · {DIMS}차원")
            return
        with httpx.Client(base_url=URL, timeout=httpx.Timeout(180, connect=10), trust_env=False) as client:
            if not args.save:
                model_digest(client)
                vectors = request_vectors(client, [yc.make_text(c) for c in chunks[:3]])
                print(f"연결 테스트 성공 · {MODEL} · {len(vectors)}개 · {DIMS}차원 · 저장 안 함")
                return
            data = build(client, chunks, CACHE)
        if chunks != load_chunks():
            raise ValueError("처리 중 청크가 바뀌었습니다. 다시 실행하세요.")
        verify(data, chunks)
        yc.save(OUTPUT, data)
        print(f"저장 완료 · {len(chunks):,}개 · {DIMS}차원 · {OUTPUT}")
    except httpx.HTTPStatusError as exc:
        parser.error(f"Ollama {exc.request.url.path} HTTP {exc.response.status_code} · 모델과 서버 상태 확인 필요")
    except httpx.RequestError as exc:
        parser.error(f"Ollama {URL} · {type(exc).__name__} · SSH 터널 복구 후 같은 명령을 다시 실행하세요.")
    except (OSError, ValueError, RuntimeError, TypeError, KeyError) as exc:
        parser.error(str(exc))


if __name__ == "__main__":
    main()
