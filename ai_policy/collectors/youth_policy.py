import requests
import json
import time
from urllib.parse import unquote
from pathlib import Path

# 저장 경로
SAVE_DIR = Path("ai_policy") / "data" / "raw"
SAVE_DIR.mkdir(parents=True, exist_ok=True)

# API 설정
SERVICE_KEY = "160b7f2f-3109-419c-8700-c70cd74d308f"
SERVICE_KEY = unquote(SERVICE_KEY.strip())

URL = "https://www.youthcenter.go.kr/go/ythip/getPlcy"

PAGE_SIZE = 100

# 검색 조건
SEARCH_CONFIG = [
    {
        "filename": "housing",
        "filters": {"lclsfNm": "주거"}
    },
    {
        "filename": "housing_subscription",
        "filters": {"plcyNm": "청약"}
    },
    {
        "filename": "youth",
        "filters": {"plcyNm": "청년"}
    },
    {
        "filename": "residence",
        "filters": {"plcyNm": "거주"}
    },
    {
        "filename": "monthly_rent",
        "filters": {"plcyNm": "월세"}
    },
    {
        "filename": "jeonse",
        "filters": {"plcyNm": "전세"}
    },
]


# 1. API 전체 페이지 수집
def get_policy(filters):

    page_num = 1
    all_policies = []

    while True:

        params = {
            "apiKeyNm": SERVICE_KEY,
            "pageNum": page_num,
            "pageSize": PAGE_SIZE,
            "pageType": 1,
            "rtnType": "json",
            **filters,
        }

        for attempt in range(3):
            try:
                response = requests.get(URL, params=params, timeout=30)
                response.raise_for_status()
                break

            except requests.HTTPError as error:
                status = error.response.status_code
                print(
                    f"페이지 {page_num} 요청 실패: HTTP {status} "
                    f"(시도 {attempt + 1}/3)",
                    flush=True
                )

                # This provider can return a transient 400 for valid page parameters.
                if status not in (400, 429, 500, 502, 503, 504) or attempt == 2:
                    raise RuntimeError(
                        f"온통청년 API 요청 실패: 페이지 {page_num}, HTTP {status}"
                    ) from None

            except (requests.ConnectionError, requests.Timeout) as error:
                print(
                    f"페이지 {page_num} 요청 실패: {type(error).__name__} "
                    f"(시도 {attempt + 1}/3)",
                    flush=True
                )

                if attempt == 2:
                    raise RuntimeError(
                        f"온통청년 API 연결 실패: 페이지 {page_num}"
                    ) from None

            time.sleep(2 ** (attempt + 1))

        data = response.json()

        # 정책 목록 추출
        result = data["result"]
        policies = result["youthPolicyList"] or []

        # 검색 결과가 없으면 반복 종료
        if not policies:
            break

        # 가져온 정책을 기존 리스트에 추가
        all_policies.extend(policies)

        # 전체 정책 개수
        total_count = int(result["pagging"]["totCount"])

        print(
            f"{filters} | "
            f"페이지: {page_num} | "
            f"수집: {len(all_policies)}/{total_count}"
        )

        # 모든 정책을 수집했으면 종료
        if len(all_policies) >= total_count:
            break

        # 다음 페이지로 이동
        page_num += 1

        # API 과도한 요청 방지
        time.sleep(0.5)

    return all_policies


# 2. JSON 파일 저장
def save_json(data, filename):

    save_path = SAVE_DIR / f"{filename}.json"

    with open(save_path, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=4)

    print(f"저장 완료: {save_path}")
    print(f"총 수집 개수: {len(data)}개\n")


# 3. 전체 검색 조건 반복 실행
if __name__ == "__main__":

    for config in SEARCH_CONFIG:

        try:
            data = get_policy(config["filters"])
            save_json(data, config["filename"])

        except Exception as e:
            print(f"[{config['filename']}] 오류: {e}")

    print("전체 데이터 수집 종료")
