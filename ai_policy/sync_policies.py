import sys

from ai_policy.collectors import youth_policy
from ai_policy.preprocessing import compare_policies
from ai_policy.loaders.load_policies import (
    connect_db,
    convert_policy,
    UPSERT_SQL
)

def sync_policies(sync_date):
    # 1. 정책 데이터 모으기
    collected = []
    
    for config in youth_policy.SEARCH_CONFIG:
        policies = youth_policy.get_policy(config["filters"])
        collected.append((config["filename"], policies))
        
    # 2. 수집한 데이터를 파일로 저장
    for filename, policies in collected:
        youth_policy.save_json(policies, filename)
        
    # 3. 중복 제거
    merged, duplicates = compare_policies.compare_policies()
    
    if not merged:
        raise ValueError("수집된 정책이 없습니다.")
    
    compare_policies.save_json(
        merged,
        compare_policies.MERGED_PATH
    )
    
    compare_policies.save_json(
        duplicates,
        compare_policies.DUPLICATE_PATH
    )
    
    # 4. 저장하기 좋게 변환하고 적재한다.
    rows = [convert_policy(policy) for policy in merged]
    
    with connect_db() as conn:
        with conn.cursor() as cursor:
            cursor.executemany(UPSERT_SQL, rows)
            
            # 5. 데이터 수집 & 저장이 완료되었음을 기록
            cursor.execute("""
                UPDATE public.policy_sync_runs
                SET status = 'SUCCESS',
                    policy_count = %s,
                    finished_at = CURRENT_TIMESTAMP
                WHERE source_code = 'youth'
                  AND sync_date = %s
                  AND status = 'RUNNING'
            """, (len(rows), sync_date))

            if cursor.rowcount != 1:
                raise RuntimeError("수집 실행 기록이 유효하지 않습니다.")
    
    print(f"정책 {len(rows)}개 동기화 완료")
    
if __name__ == "__main__":
    try:
        sync_policies(sys.argv[1])
    except Exception as error:
        print(f"정책 동기화 실패: {type(error).__name__}")
        sys.exit(1)