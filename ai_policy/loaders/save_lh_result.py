import json
from pathlib import Path

from psycopg.types.json import Jsonb
from ai_policy.loaders.load_policies import connect_db


# 저장할 공고 번호
PAN_ID = "2015122300021185"

# JSON 파일 경로
BASE_DIR = Path(__file__).resolve().parents[1]

JSON_PATH = (
    BASE_DIR
    / "data"
    / "lh_batch"
    / f"{PAN_ID}_requirements.json"
)


# JSON 파일 읽기
def load_result():
    with open(JSON_PATH, "r", encoding="utf-8-sig") as file:
        data = json.load(file)

    if data["pan_id"] != PAN_ID:
        raise ValueError("공고 번호가 일치하지 않습니다.")

    if data["status"] not in ("EXTRACTED", "NEEDS_REVIEW"):
        raise ValueError("저장할 수 없는 분석 상태입니다.")

    if not data["eligibility"] or not data["documents"]:
        raise ValueError("분석 결과가 비어 있습니다.")

    return data


# PostgreSQL 저장
def save_result():

    data = load_result()

    print(f"공고 번호: {data['pan_id']}")
    print(f"지원 조건: {len(data['eligibility'])}개")
    print(f"제출 서류: {len(data['documents'])}개")
    print(f"서류 그룹: {len(data['document_groups'])}개")
    print(f"분석 상태: {data['status']}")

    sql = """
        UPDATE public.housing_policies
        SET extracted_requirements = %s,
            updated_at = CURRENT_TIMESTAMP
        WHERE source_code = 'lh'
          AND external_policy_id = %s
          AND extracted_requirements IS NULL
        RETURNING policy_id, title
    """

    with connect_db() as conn:
        with conn.cursor() as cursor:

            cursor.execute(
                sql,
                (
                    Jsonb(data),
                    PAN_ID
                )
            )

            if cursor.rowcount != 1:
                raise ValueError(
                    "공고가 없거나 이미 분석 결과가 저장되어 있습니다."
                )

            result = cursor.fetchone()

            print(f"정책 ID: {result[0]}")
            print(f"공고명: {result[1]}")

            confirm = input("저장하려면 YES를 입력하세요: ")

            if confirm != "YES":
                conn.rollback()
                print("저장을 취소했습니다.")
                return

    print("PostgreSQL 저장 완료!")


if __name__ == "__main__":
    save_result()