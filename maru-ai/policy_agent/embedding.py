import argparse
import json
import math

import httpx

from policy_agent.chunker import BATCH


# 학원 Ollama 서버
URL = "http://127.0.0.1:11434"

# 임베딩 모델
MODEL = "bge-m3:latest"

# 임베딩 벡터 차원
DIMS = 1024

def make_text(chunk):
    """검색 문서에서 임베딩용 텍스트를 구성한다."""

    parts =[
        "지원 조건" if chunk["type"] == "eligibility"
        else "제출 서류",

        chunk["applicant_group"],

        chunk["document_name"] or chunk["category"],

        chunk["quote"],
    ]

    return "\n".join(p for p in parts if p)

def embed(client, texts):
    """여러 문장을 임베딩 벡터로 변환한다."""

    response = client.post(
        "/api/embed",
        json={
            "model": MODEL,
            "input": texts,
            "truncate": False,
        }
    )

    # 모델 설치 여부 확인
    if response.status_code == 404:
        raise RuntimeError(
            f"Ollama에서 {MODEL} 설치 여부를 확인하세요."
        )

    response.raise_for_status()

    # 임베딩 결과 추출
    vectors = response.json()["embeddings"]

    # 입력 문장 개수와 결과 개수 비교
    if len(vectors) != len(texts):
        raise ValueError(
            "입력과 벡터 개수가 다릅니다."
        )

    # 벡터 차원 및 값 검증
    for v in vectors:
        if (
            len(v) != DIMS
            or not all(map(math.isfinite, v))
            or not any(v)
        ):
            raise ValueError(
                "벡터 차원 또는 값이 잘못됐습니다."
            )

    return vectors

def main():

    parser = argparse.ArgumentParser()

    parser.add_argument(
        "--pan-id",
        required=True
    )

    parser.add_argument(
        "--save",
        action="store_true"
    )

    args = parser.parse_args()

    pan = args.pan_id

    if not pan.isdecimal():
        parser.error("공고 번호는 숫자로 입력하세요.")

    # 청킹 파일 경로
    path = BATCH / "chunks" / f"{pan}_chunks.json"

    # 청킹 파일 읽기
    chunks = json.loads(
        path.read_text(encoding="utf-8-sig")
    )

    # 파일 내용 검증
    if not chunks or any(
        c["pan_id"] != pan for c in chunks
    ):
        raise ValueError(
            "빈 파일이거나 공고 번호가 다릅니다."
        )
    
    #여러 문장을 한 번에 임베딩하기

    # 기본 실행은 3개만 테스트
    # --save 실행은 전체 문서 처리
    selected = chunks if args.save else chunks[:3]

    rows = []

    # Ollama 서버 연결
    with httpx.Client(
        base_url=URL,
        timeout=120,
        trust_env=False
    ) as client:

        # 8개씩 묶어서 처리
        for i in range(0, len(selected), 8):

            batch = selected[i:i + 8]

            # 임베딩용 텍스트 생성
            texts = [
                make_text(c) for c in batch
            ]

            # 임베딩 생성
            vectors = embed(client, texts)

            # 기존 문서와 벡터 연결
            for c, v in zip(
                batch,
                vectors,
                strict=True
            ):
                rows.append({
                    "chunk": c,
                    "embedding": v
                })

            # 진행 상황 출력
            print(
                f"{len(rows)}/{len(selected)} 완료",
                flush=True
            )
    print("벡터 차원", len(rows[0]["embedding"]))

    print(
        "첫 벡터 앞 5개",
        rows[0]["embedding"][:5]
    )

    # 임베딩 결과 저장하기
    if args.save:

        # 저장 경로
        out = (
            BATCH
            / "embeddings"
            / f"{pan}_bge-m3.json"
        )

        out.parent.mkdir(exist_ok=True)

        # 모델 정보와 검색 문서 저장
        data = {
            "model": MODEL,
            "dimensions": DIMS,
            "records": rows
        }

        # 임시 파일에 먼저 저장
        tmp = out.with_suffix(".tmp")

        tmp.write_text(
            json.dumps(
                data,
                ensure_ascii=False
            ),
            encoding="utf-8"
        )

        # 저장이 완료되면 최종 파일로 변경
        tmp.replace(out)

        print("저장 완료", out)

if __name__ == "__main__":
    main()