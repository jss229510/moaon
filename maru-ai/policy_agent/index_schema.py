import argparse
from getpass import getpass

import httpx

from policy_agent.elastic_client import create_client

# Elasticsearch 인덱스 이름
INDEX_NAME = "lh_requirements_v1"

# Elasticsearch 인덱스 구조
INDEX_SCHEMA = {
    "settings": {
        "number_of_shards": 1,
        "number_of_replicas": 0
    },

    "mappings": {
        "dynamic": "strict",

        "properties": {
            # LH 공고 번호
            "pan_id": {
                "type": "keyword"
            },

            # PDF 파일 번호
            "file_id": {
                "type": "keyword"
            },

            # PDF 파일명
            "file_name": {
                "type": "keyword"
            },

            # 지원 조건 및 서류 항목 식별자
            "item_id": {
                "type": "keyword"
            },

            # 지원 조건 / 제출 서류 구분
            "type": {
                "type": "keyword"
            },

            # 지원 대상
            "applicant_group": {
                "type": "text",
                "analyzer": "nori",
                "fields": {
                    "keyword": {
                        "type": "keyword"
                    }
                }
            },

            # 자격 조건 분류
            "category": {
                "type": "text",
                "analyzer": "nori"
            },

            # 제출 서류명
            "document_name": {
                "type": "text",
                "analyzer": "nori"
            },

            # AI 추출 조건
            "condition": {
                "type": "text",
                "analyzer": "nori"
            },

            # PDF 원문 근거
            "quote": {
                "type": "text",
                "analyzer": "nori"
            },

            # 임베딩 벡터
            "embedding": {
                "type": "dense_vector",
                "dims": 1024,
                "index": True,
                "similarity": "cosine"
            },
            
            # PDF 페이지 번호
            "page": {
                "type": "integer"
            },

            # 분석 상태
            "status": {
                "type": "keyword"
            }
        }
    }
}

def validate_schema(client: httpx.Client):
    """인덱스 생성 전 매핑 구조를 검증한다."""

    response = client.post(
    "/_index_template/_simulate",
    json={
        "index_patterns": [INDEX_NAME],
        "template": INDEX_SCHEMA
        }
    )

    response.raise_for_status()

    print("인덱스 구조 검증 성공!")

def create_index(client: httpx.Client):
    """LH 공고문 검색용 인덱스를 생성한다."""

    # 기존 인덱스 존재 여부 확인
    response = client.head(f"/{INDEX_NAME}")

    if response.status_code == 200:

        # 기존 인덱스 매핑 조회
        url = f"/{INDEX_NAME}/_mapping"

        current = client.get(url)

        current.raise_for_status()

        fields = current.json()[INDEX_NAME]["mappings"]["properties"]

        # 우리가 추가할 벡터 필드 설정
        expected = INDEX_SCHEMA["mappings"]["properties"]["embedding"]

        # 이미 벡터 필드가 존재하는 경우
        if "embedding" in fields:

            print("기존 벡터 설정", fields["embedding"])

            return

        # 기존 인덱스에 벡터 필드 추가
        result = client.put(
            url,
            json={
                "properties": {
                    "embedding": expected
                }
            }
        )

        result.raise_for_status()

        print("벡터 필드 추가 응답", result.json())

        return

    if response.status_code != 404:
        response.raise_for_status()

    # 인덱스 생성
    response = client.put(
        f"/{INDEX_NAME}",
        json=INDEX_SCHEMA
    )

    response.raise_for_status()

    result = response.json()

    if result.get("acknowledged"):
        print(f"인덱스 생성 완료: {INDEX_NAME}")
    else:
        print("생성 요청 결과를 다시 확인해 주세요.")

def check_index(client: httpx.Client):
    """생성된 인덱스의 필드 구조를 확인한다."""

    response = client.get(
        f"/{INDEX_NAME}/_mapping"
    )

    response.raise_for_status()

    result = response.json()

    properties = result[INDEX_NAME]["mappings"]["properties"]

    print("\n생성된 인덱스 필드 목록")

    for field, info in properties.items():
        print(f"{field:20} {info['type']}")

    print(f"\n총 필드 수: {len(properties)}개")

if __name__ == "__main__":

    parser = argparse.ArgumentParser()

    parser.add_argument(
        "--create",
        action="store_true",
        help="Elasticsearch 인덱스 생성"
    )

    args = parser.parse_args()

    password = getpass(
        "Elasticsearch 비밀번호 입력: "
    )

    try:
        with create_client(password) as client:

            # 인덱스 구조 검증
            validate_schema(client)

            # --create 옵션을 입력한 경우에만 생성
            if args.create:
                create_index(client)
                check_index(client)

    except httpx.HTTPStatusError as e:
        print("HTTP 오류:", e.response.status_code)
        print("오류 내용:", e.response.text)

    except httpx.RequestError as e:
        print("연결 오류:", e)

    except FileNotFoundError as e:
        print("인증서 오류:", e)