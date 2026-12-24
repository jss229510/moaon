import json
from pathlib import Path
from datetime import datetime
from urllib.parse import urlsplit

from psycopg.types.json import Jsonb

from ai_policy.loaders.load_policies import (
    connect_db,
    UPSERT_SQL,
    text
)

JSON_PATH = (
    Path(__file__).resolve().parents[1]
    / "data/raw/lh/notice_details.json"
)

def parse_date(value):
    for date_format in ("%Y.%m.%d", "%Y%m%d", "%Y-%m-%d"):
        try:
            return datetime.strptime(value, date_format).date()
        except ValueError:
            continue

    return None

def get_start_date(detail):
    dates = [
        parse_date(text(schedule, "SBSC_ACP_ST_DT"))
        for block in detail
        for schedule in block.get("dsSplScdl", [])
    ]
    
    if dates and dates[0] is not None and len(set(dates)) == 1:
        return dates[0]
    
    return None

def get_application_url(notice):
    url = text(notice, "DTL_URL")
    
    try:
        parsed = urlsplit(url)
        
        if parsed.scheme in ("http", "https") and parsed.hostname:
            return url

    except ValueError:
        pass

    return None

def convert_lh_policy(record):
    notice = record["notice"]
    detail = record["detail"]
    
    external_id = text(notice, "PAN_ID")
    title = text(notice, "PAN_NM")
    
    policy_type = (
        text(notice, "AIS_TP_CD_NM")
        or text(notice, "UPP_AIS_TP_NM")
    )
    
    if not all((external_id, title, policy_type)):
        raise ValueError("필수 LH 공고 정보가 누락되었습니다.")
    
    start_date = get_start_date(detail)
    end_date = parse_date(text(notice, "CLSG_DT"))
    
    status_map = {
        "접수중": "OPEN",
        "접수마감": "CLOSED"
    }
    
    status = status_map.get(
        text(notice, "PAN_SS"),
        "UNKNOWN"
    )
    
    raw_payload = {
        **notice,
        "detail": detail,
        "detail_status": record["status"]
    }
    
    return (
        title,
        "한국토지주택공사",
        policy_type,
        "입주 자격은 모집공고 원문 확인",
        None,
        get_application_url(notice),
        start_date,
        end_date,
        status,
        "lh",
        external_id,
        Jsonb(raw_payload)
    )
    
def load_lh_policies():
    with open(JSON_PATH, "r", encoding="utf-8-sig") as file:
        records = json.load(file)
        
    rows = []
    
    for record in records:
        if record.get("status") != "SUCCESS" or not record.get("detail"):
            print(f"상세 수집 실패로 제외: {record['notice']['PAN_ID']}")
            continue

        rows.append(convert_lh_policy(record))
        
    if not rows:
        raise ValueError("적재할 LH 공고가 없습니다.")
    
    if len({row[10] for row in rows}) != len(rows):
        raise ValueError("중복된 LH 공고 번호가 존재합니다.")
    
    with connect_db() as conn:
        with conn.cursor() as cursor:
            cursor.executemany(UPSERT_SQL, rows)
            
    print(f"LH 공고 {len(rows)}개 적재 완료")
    
if __name__ == "__main__":
    load_lh_policies()