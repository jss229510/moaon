import argparse
import time
from datetime import date

from ai_policy.collectors import lh_policy
from ai_policy.loaders.load_policies import connect_db, UPSERT_SQL
from ai_policy.loaders.load_lh_policies import convert_lh_policy


def sync_lh_policies(sync_date):
    notices = lh_policy.get_notices()

    if not notices:
        raise ValueError("수집된 LH 공고가 없습니다.")

    lh_policy.save_json(notices, "notices.json")

    details = []
    rows = []

    for index, notice in enumerate(notices, start=1):
        record = {
            "notice": notice,
            "detail": None,
            "status": "FAILED"
        }

        try:
            record["detail"] = lh_policy.get_notice_detail(notice)
            record["status"] = "SUCCESS"

            rows.append(convert_lh_policy(record))

            print(f"LH 상세 수집: {index}/{len(notices)}")

        except (RuntimeError, ValueError, KeyError) as error:
            record["status"] = "FAILED"

            print(
                f"LH 상세 처리 실패: {notice.get('PAN_ID')} "
                f"{type(error).__name__} - {error}"
            )

        details.append(record)
        time.sleep(0.5)

    lh_policy.save_json(details, "notice_details.json")

    if not rows:
        raise ValueError("적재할 LH 공고가 없습니다.")

    if len({row[10] for row in rows}) != len(rows):
        raise ValueError("중복된 LH 공고 번호가 존재합니다.")

    status = "SUCCESS" if len(rows) == len(notices) else "FAILED"

    with connect_db() as conn:
        with conn.cursor() as cursor:
            cursor.executemany(UPSERT_SQL, rows)

            cursor.execute("""
                UPDATE public.policy_sync_runs
                SET status = %s,
                    policy_count = %s,
                    finished_at = CURRENT_TIMESTAMP
                WHERE source_code = 'lh'
                  AND sync_date = %s
                  AND status = 'RUNNING'
            """, (status, len(rows), sync_date))

            if cursor.rowcount != 1:
                raise RuntimeError("LH 수집 실행 기록이 유효하지 않습니다.")

    print(f"LH 공고 {len(rows)}개 적재 완료")

    return status


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("sync_date", type=date.fromisoformat)
    args = parser.parse_args()

    try:
        status = sync_lh_policies(args.sync_date)

        if status == "FAILED":
            raise SystemExit(1)

    except Exception as error:
        print(f"LH 동기화 실패: {type(error).__name__}")
        raise SystemExit(1)