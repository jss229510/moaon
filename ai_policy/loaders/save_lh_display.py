import json
from pathlib import Path

from psycopg.types.json import Jsonb
from ai_policy.loaders.load_policies import connect_db

root = Path(__file__).resolve().parents[2]
path = root / "output" / "2015122300021142_display_preview.json"
data = json.loads(path.read_text(encoding="utf-8"))
display = data.pop("lhDisplay")

with connect_db() as conn:
    with conn.cursor() as cursor:
        cursor.execute(
            """
            UPDATE public.housing_policies
            SET extracted_requirements = jsonb_set(
                extracted_requirements, '{lhDisplay}', %s::jsonb
            ),
                updated_at = CURRENT_TIMESTAMP
            WHERE source_code = 'lh'
              AND external_policy_id = %s
              AND extracted_requirements = %s::jsonb
            RETURNING policy_id, title
            """,
            (Jsonb(display), data["pan_id"], Jsonb(data)),
        )
        row = cursor.fetchone()
        if row is None:
            raise SystemExit("저장하지 않았습니다. 기존 DB 내용과 확인용 파일을 비교해 주세요.")
        print(row)
        if input("이 공고에 요약을 저장하려면 YES를 입력하세요. ") != "YES":
            conn.rollback()
            print("저장을 취소했습니다.")
        else:
            print("저장 완료")