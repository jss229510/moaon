import json
import time
from datetime import date, timedelta
from pathlib import Path
from urllib.parse import unquote

import requests
from dotenv import dotenv_values

ROOT_DIR = Path(__file__).resolve().parents[2]
SAVE_DIR = ROOT_DIR / "ai_policy/data/raw/lh"

config = dotenv_values(ROOT_DIR / "backend/.env")
SERVICE_KEY = unquote(config["LH_POLICY_API_KEY"].strip())

BASE_URL = "https://apis.data.go.kr/B552555"

LIST_URL = f"{BASE_URL}/lhLeaseNoticeInfo1/lhLeaseNoticeInfo1"

DETAIL_URL = (
    f"{BASE_URL}/lhLeaseNoticeDtlInfo1/getLeaseNoticeDtlInfo1"
)

PAGE_SIZE = 100

# API 응답을 요청하고 검증한다
def request_json(url, params):
    try:
        response = requests.get(url, params=params, timeout=30)
        
        if response.status_code != 200:
            raise RuntimeError(f"LH API HTTP {response.status_code}")
        
        data = response.json()
        
    except (requests.RequestException, ValueError) as error:
        raise RuntimeError(
            f"LH API request failed: {type(error).__name__}"
        ) from None
        
    if not isinstance(data, list):
        raise ValueError("Unexpected LH response format")

    headers = get_rows(data, "resHeader")

    if not headers or headers[0].get("SS_CODE") != "Y":
        raise RuntimeError("LH API returned an error")

    return data

# LH 응답에서 행(데이터 레코드)을 추출
def get_rows(data, key):
    for item in data:
        if key in item:
            return item[key] or []
        
    return []

# 모든 공고문 모으기
def get_notices():
    page = 1
    all_notices = []
    today = date.today()
    
    while True:
        params = {
            "ServiceKey": SERVICE_KEY,
            "PG_SZ": PAGE_SIZE,
            "PAGE": page,
            "UPP_AIS_TP_CD": "06",
            "PAN_NT_ST_DT": (
                today - timedelta(days=365)
            ).strftime("%Y.%m.%d"),
            "CLSG_DT": (
                today + timedelta(days=365)
            ).strftime("%Y.%m.%d")
        }
        
        data = request_json(LIST_URL, params)
        notices = get_rows(data, "dsList")
        
        if not notices:
            if all_notices:
                raise RuntimeError("LH collection ended unexpectedly")

            break
        
        all_notices.extend(notices)
        
        total_count = int(notices[0]["ALL_CNT"])
        
        print(
            f"페이지: {page} | "
            f"수집: {len(all_notices)}/{total_count}"
        )
        
        if len(all_notices) >= total_count:
            break
        
        page += 1
        time.sleep(0.5)
        
    return all_notices

# 선택한 공고의 상세 정보를 조회하라
def get_notice_detail(notice):
    params = {
        "serviceKey": SERVICE_KEY,
        "PAN_ID": notice["PAN_ID"],
        "SPL_INF_TP_CD": notice["SPL_INF_TP_CD"],
        "CCR_CNNT_SYS_DS_CD": notice["CCR_CNNT_SYS_DS_CD"],
        "UPP_AIS_TP_CD": notice["UPP_AIS_TP_CD"]
    }
    
    if notice.get("AIS_TP_CD"):
        params["AIS_TP_CD"] = notice["AIS_TP_CD"]
        
    return request_json(DETAIL_URL, params)

# 모은 데이터를 저장
def save_json(data, filename):
    SAVE_DIR.mkdir(parents=True, exist_ok=True)

    save_path = SAVE_DIR / filename

    with open(save_path, "w", encoding="utf-8") as file:
        json.dump(data, file, ensure_ascii=False, indent=4)

    print(f"저장 완료: {save_path}")
    
if __name__ == "__main__":
    notices = get_notices()
    save_json(notices, "notices.json")

    details = []

    for index, notice in enumerate(notices, start=1):
        try:
            detail = get_notice_detail(notice)

            details.append({
                "notice": notice,
                "detail": detail,
                "status": "SUCCESS"
            })

            print(f"상세 수집: {index}/{len(notices)}")

        except (RuntimeError, ValueError, KeyError) as error:
            details.append({
                "notice": notice,
                "detail": None,
                "status": "FAILED"
            })

            print(f"상세 수집 실패: {notice.get('PAN_ID')}")

        time.sleep(0.5)

    save_json(details, "notice_details.json")