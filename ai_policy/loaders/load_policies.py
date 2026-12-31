import json
import re
from pathlib import Path
from datetime import datetime
from urllib.parse import parse_qsl, urlencode, urlsplit

import psycopg
from psycopg.types.json import Jsonb
from dotenv import dotenv_values

# 파일 경로
ROOT_DIR = Path(__file__).resolve().parents[2]
JSON_PATH = ROOT_DIR / "ai_policy/data/processed/merged_policies.json"
ENV_PATH = ROOT_DIR / "backend/.env"

# DB에 연결
def connect_db():
    config = dotenv_values(ENV_PATH)
    
    # Spring JDBC와 libpq는 접속 세션 이름에 서로 다른 키를 사용한다.
    uri = urlsplit(config["DB_URL"].removeprefix("jdbc:"))
    params = [("application_name" if key == "ApplicationName" else key, value)
              for key, value in parse_qsl(uri.query, keep_blank_values=True)]
    return psycopg.connect(
        uri._replace(query=urlencode(params)).geturl(),
        user=config["DB_USERNAME"],
        password=config["DB_PASSWORD"],
        connect_timeout=5
    )
    
# 로드 JSON 파일
def load_json():
    with open(JSON_PATH, "r", encoding="utf-8-sig") as file:
        policies = json.load(file)
        
    if not isinstance(policies, list) or not policies:
        raise ValueError("정책 데이터가 비어 있거나 형식이 잘못되었습니다.")
    
    return policies

def text(policy, key):
    return str(policy.get(key) or "").strip()

# 원본은 보존하고, 원본을 요약한 것을 글자수 제한
def limit_text(value, max_length):
    suffix = "... (원문 확인)"
    
    if len(value) <= max_length:
        return value
    
    return value[:max_length - len(suffix)] + suffix

# 지원대상이나 자격요건에 대한 내용을 모아 요약 문자열로 만듬
def get_eligibility(policy):
    parts = []
    
    min_age = text(policy, "sprtTrgtMinAge")
    max_age = text(policy, "sprtTrgtMaxAge")
    
    if(
        min_age.isdigit()
        and max_age.isdigit()
        and 0 < int(max_age)
        and int(min_age) <= int(max_age)
    ):
        parts.append(f"연령: {min_age}~{max_age}세")
        
    fields = [
        ("earnEtcCn", "소득 조건"),
        ("addAplyQlfcCndCn", "추가 자격"),
        ("ptcpPrpTrgtCn", "참여 제한")
    ]
    
    for key, label in fields:
        value = text(policy, key)
        
        if value:
            parts.append(f"{label}: {value}")
            
        summary = "\n".join(parts) or "신청 자격은 원문 확인"
        
        return limit_text(summary, 1000)
    
# 신청 기간(날짜)과 진행상태를 db나 화면에 쓰기 좋은 형태로 변환함
def get_application_period(policy):
    period = text(policy, "aplyYmd")
    
    if period in ("상시", "상시 신청"):
        return None, None, "OPEN"
    
    match = re.fullmatch(r"(\d{8})\s*~\s*(\d{8})", period)
    
    if not match:
        return None, None, "UNKNOWN"
    
    try:
        start_date = datetime.strptime(match.group(1), "%Y%m%d").date()
        end_date = datetime.strptime(match.group(2), "%Y%m%d").date()
    except ValueError:
        return None, None, "UNKNOWN"
    
    if start_date > end_date:
        return None, None, "UNKNOWN"
    
    today = datetime.now().date()
    
    if today < start_date:
        status = "UPCOMING"
    elif today > end_date:
        status = "CLOSED"
    else:
        status = "OPEN"
        
    return start_date, end_date, status

# 유효한 신청 페이지 또는 참고용 웹사이트 주소를 찾는다
def get_application_url(policy):
    for key in ("aplyUrlAddr", "refUrlAddr1", "refUrlAddr2"):
        url = text(policy, key)
        
        if url.startswith("www."):
            url = "https://" + url
            
        try:
            parsed = urlsplit(url)
        except ValueError:
            continue
        
        if(
            parsed.scheme in ("http", "https")
            and parsed.hostname
            and len(url) <= 500
        ):
            return url
        
    query = urlencode({"plcyNo": policy["plcyNo"]})
    
    return (
        "https://www.youthcenter.go.kr/"
        "youngPlcyUnif/youngPlcyUnifDtl?"
        + query
    )
    
# 온통청년 API에서 받아온 원본 데이터 항목들을 내 DB 테이블 컬럼 구조에 맞게 변환 해줌
def convert_policy(policy):
    start_date, end_date, status = get_application_period(policy)
    
    policy_id = text(policy, "plcyNo")
    title = text(policy, "plcyNm")
    organization = text(policy, "sprvsnInstCdNm")
    policy_type = text(policy, "mclsfNm")
    
    if not all((policy_id, title, organization, policy_type)):
        raise ValueError("필수 정책 정보가 누락되었습니다.")
    
    return (
        title,
        organization,
        policy_type,
        get_eligibility(policy),
        limit_text(text(policy, "plcySprtCn"), 1000),
        get_application_url(policy),
        start_date,
        end_date,
        status,
        "youth",
        policy_id,
        Jsonb(policy)
    )
    
# 정책 추가 또는 업데이트
UPSERT_SQL = """
INSERT INTO public.housing_policies (
    title,
    organization,
    policy_type,
    eligibility_summary,
    benefit_summary,
    application_url,
    start_date,
    end_date,
    status,
    source_code,
    external_policy_id,
    raw_payload
)
VALUES (
    %s, %s, %s, %s, %s, %s,
    %s, %s, %s, %s, %s, %s
)
ON CONFLICT (source_code, external_policy_id)
DO UPDATE SET
    title = EXCLUDED.title,
    organization = EXCLUDED.organization,
    policy_type = EXCLUDED.policy_type,
    eligibility_summary = EXCLUDED.eligibility_summary,
    benefit_summary = EXCLUDED.benefit_summary,
    application_url = EXCLUDED.application_url,
    start_date = EXCLUDED.start_date,
    end_date = EXCLUDED.end_date,
    status = EXCLUDED.status,
    raw_payload = EXCLUDED.raw_payload,
    updated_at = CURRENT_TIMESTAMP;
"""

# PostgreSQL에 적재하기
def load_policies():
    policies = load_json()
    rows = [convert_policy(policy) for policy in policies]
    
    with connect_db() as conn:
        with conn.cursor() as cursor:
            cursor.executemany(UPSERT_SQL, rows)
            
    print(f"정책 {len(rows)}개 적재 완료")
    
if __name__ == "__main__":
    load_policies()