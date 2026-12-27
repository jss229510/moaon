import argparse
import json
from collections import Counter
from pathlib import Path

# 프로젝트 최상위 경로
ROOT = Path(__file__).resolve().parents[2]

# LH 분석 결과 저장 경로
BATCH = ROOT / "ai_policy" / "data" / "lh_batch"

def build_chunks(data):
    """LH 분석 결과를 원문 근거 단위로 분리한다."""

    pan_id = str(data["pan_id"])

    # 변환된 검색 문서를 담을 리스트
    chunks = []

    # 지원 조건과 제출 서류를 순서대로 처리
    for kind in ("eligibility", "documents"):

        for n, item in enumerate(data[kind], start=1):

            # PDF 파일 식별번호
            file_id = str(item["file_id"])

            # 같은 조건의 근거들을 묶기 위한 ID
            item_id = f"{pan_id}_{file_id}_{kind}_{n:04d}"

            # PDF 전체 페이지 수
            page_count = data["analysis_files"][file_id]["page_count"]

            # 원문 근거 존재 여부 확인
            if not item["evidence"]:
                raise ValueError(f"{item_id} 근거 없음")

            # 원문 근거별로 검색 문서 생성
            for evidence in item["evidence"]:

                page = evidence["page"]
                quote = evidence["quote"]

                # 페이지 번호 검증
                if type(page) is not int or not 1 <= page <= page_count:
                    raise ValueError(
                        f"{item_id} 페이지 오류 {page}"
                    )

                # 원문 내용 검증
                if not isinstance(quote, str) or not quote.strip():
                    raise ValueError(f"{item_id} 인용문 없음")

                # Elasticsearch 문서 구조로 변환
                chunks.append({
                    "pan_id": pan_id,
                    "file_id": file_id,
                    "file_name": data["files"][file_id],
                    "item_id": item_id,
                    "type": kind,
                    "applicant_group": (
                        item.get("applicant_group") or ""
                    ).strip() or None,
                    "category": item.get("category"),
                    "document_name": item.get("name"),
                    "condition": item["condition"],
                    "quote": quote,
                    "page": page,
                    "status": data["status"],
                })

    if not chunks:
        raise ValueError("변환할 근거가 없습니다.")

    return chunks

def main():

    parser = argparse.ArgumentParser()

    # 공고 번호 입력
    parser.add_argument(
        "--pan-id",
        required=True
    )

    # 파일 저장 여부
    parser.add_argument(
        "--save",
        action="store_true"
    )

    args = parser.parse_args()

    # 공고 번호 검증
    if not args.pan_id.isdecimal():
        parser.error("공고 번호는 숫자만 입력하세요.")

    # 분석 결과 JSON 파일 경로
    path = BATCH / f"{args.pan_id}_requirements.json"

    # JSON 데이터 읽기
    data = json.loads(
        path.read_text(encoding="utf-8-sig")
    )

    # 공고 번호 일치 여부 확인
    if str(data["pan_id"]) != args.pan_id:
        parser.error("파일명과 공고 번호가 다릅니다.")

    # 청킹 실행
    chunks = build_chunks(data)

    # 유형별 개수 집계
    counts = Counter(c["type"] for c in chunks)

    print("분석 상태", data["status"])
    print("지원 조건 근거", counts["eligibility"])
    print("제출 서류 근거", counts["documents"])
    print("전체 검색 문서", len(chunks))

    # 첫 번째 검색 문서 미리보기
    print(
        json.dumps(
            chunks[0],
            ensure_ascii=False,
            indent=2
        )
    )

    # --save 옵션을 입력했을 때만 저장
    if args.save:
        out = BATCH / "chunks" / f"{args.pan_id}_chunks.json"

        out.parent.mkdir(exist_ok=True)

        out.write_text(
            json.dumps(
                chunks,
                ensure_ascii=False,
                indent=2
            ),
            encoding="utf-8"
        )

        print("저장 완료", out)

if __name__ == "__main__":
    main()