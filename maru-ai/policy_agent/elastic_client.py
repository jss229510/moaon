import ssl
from pathlib import Path
from getpass import getpass

import httpx

# Elasticsearch 서버 주소
ES_URL = "https://localhost:9200"

# Elasticsearch 사용자 이름
ES_USERNAME = "elastic"

# Elasticsearch 인증서 경로
ES_CA_CERT = (
    Path.home()
    / "elasticsearch-9.6.0"
    / "config"
    / "certs"
    / "http_ca.crt"
)

def create_client(password: str) -> httpx.Client:
    """Elasticsearch 연결 객체를 생성한다."""

    # 인증서 파일 존재 여부 확인
    if not ES_CA_CERT.is_file():
        raise FileNotFoundError(
            f"인증서 파일을 찾을 수 없습니다: {ES_CA_CERT}"
        )

    #SSL 인증서 설정
    ssl_context = ssl.create_default_context(cafile=str(ES_CA_CERT))

    # Elasticsearch 연결 객체 생성
    client = httpx.Client(
        base_url=ES_URL,
        auth=(ES_USERNAME, password),
        verify=ssl_context,
        timeout=10.0,
        trust_env=False,
    )

    return client

def check_connection(client: httpx.Client) -> dict:
    """Elasticsearch 서버 정보를 조회한다."""

    response = client.get("/")

    response.raise_for_status()

    return response.json()

def analyze_korean(
        client: httpx.Client,
        text: str
) -> list[str]:
    """Nori 분석기를 사용하여 한국어 문장을 분석한다."""

    body = {
        "analyzer": "nori",
        "text": text
    }

    response = client.post(
        "/_analyze",
        json=body
    )

    response.raise_for_status()

    result = response.json()

    return [
        token["token"]
        for token in result["tokens"]
    ]

if __name__ == "__main__":

    password = getpass(
        "Elasticsearch 비밀번호 입력: "
    )

    try:
        with create_client(password) as client:

            # 1. 서버 연결 테스트
            info = check_connection(client)

            print("\nElasticsearch 연결 성공!")
            print("서버 이름:", info["name"])
            print("클러스터:", info["cluster_name"])
            print("버전:", info["version"]["number"])

            # 2. 한국어 형태소 분석 테스트
            text = "청년 행복주택 입주자격 및 제출서류"

            tokens = analyze_korean(client, text)

            print("\n한국어 분석 성공!")
            print("원본 문장:", text)
            print("분석 결과:", tokens)

    except httpx.HTTPStatusError as e:
        print("HTTP 오류:", e.response.status_code)

    except httpx.RequestError as e:
        print("서버 연결 오류:", e)

    except FileNotFoundError as e:
        print("인증서 오류:", e)