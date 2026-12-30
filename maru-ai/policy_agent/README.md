# 마루 주거정책 에이전트

선택한 집과 사용자 조건을 Spring에 저장된 온통청년·LH 자료와 대조해 최대 5건을 보여준다.
규칙 기반으로 동작하며 GPU, Ollama, PDF 재분석이 필요 없다. 정책 API는 읽기 전용으로 호출한다.

## PowerShell에서 실행하기

Spring Boot를 실행한 상태에서 저장소 루트의 **새 터미널**을 사용한다.
Python 3.12 환경이 없는 새 프로젝트에서는 `maru-ai`에서 `poetry install --no-root` 후
아래 `.\.venv\Scripts\python.exe`를 `poetry run python`으로 바꿔 실행한다.

```powershell
Set-Location .\maru-ai
.\.venv\Scripts\python.exe -m policy_agent --region "서울특별시 노원구" --lease-type MONTHLY --age 26 --homeless yes --deposit-won 10000000 --monthly-rent-won 500000
```

지역은 시도부터 입력한다. 금액은 실제 매물의 원 단위 금액이다. 전세는 `--lease-type JEONSE`를 쓴다.
모르는 나이, 무주택 여부, 금액은 생략한다. Spring 주소 기본값은 `http://127.0.0.1:8080`이고
`MARU_SPRING_ORIGIN` 또는 `--spring-origin`으로 바꿀 수 있다.

### LH 공고만 비교하기

```powershell
.\.venv\Scripts\python.exe -m policy_agent --region "강원 원주시" --source lh
.\.venv\Scripts\python.exe -m policy_agent --region "서울 노원구" --source lh
```

`--source youth`는 온통청년만 조회한다. 제공처를 생략하면 둘을 함께 비교한다.

## 결과 읽기

| 필드 | 의미 |
|---|---|
| `status` | `ok`는 조회 성공, `empty`는 근거가 있는 후보 없음, `needs_input`은 매물 또는 지역 정보 부족 |
| `data.policies[].title` | 후보 정책명 |
| `evidence` | 공식 URL과 자료 수정일 또는 게시일. 온통청년의 숫자형 공고 ID가 있으면 상세 링크도 제공 |
| `checks` | 지역, 일정, 금액 비교 결과와 원문에서 확인할 항목 |
| `eligibility` | 항상 `needs_check`. 소득·자산, 예외, 중복 수급 등은 별도 확인 필요 |

### 선별 기준과 한계

- `matching.py`에서 지역, 신청 기간, 제목의 계약 유형, 명시된 연령 범위를 비교한다.
  시군구가 자료에 없으면 시도 단위 후보가 포함될 수 있다. 연령 예외와 복잡한 계약 유형은 놓칠 수 있다.
- 온통청년의 `(거주기준)`에 보증금·월세가 만원 단위로 명시된 경우에만 실제 매물 금액과 비교한다.
  기준 초과나 무주택 조건 충돌은 순위를 낮추고 확인 항목에 남긴다.
  가구 소득 환산이나 지원액 계산은 하지 않는다. 지원금 필드는 `null`, 중복 수급은 `unknown`이다.
- LH는 별도 입주 모집으로 표시한다. 단지별 주소와 일정이 있으면 해당 지역을 대조하고,
  `lhDisplay`가 있으면 지원 대상과 공통 서류 예시를 최대 4개씩 표시한다.
- 지역·접수 일정·계약 유형·금액 일치도 순으로 점수를 합산한다. 같은 ID 또는 같은 제목과 원문 URL을 가진 중복은 한 건만 남긴다.
  공식 HTTPS 원문과 기준일이 없는 자료, 마감 자료는 제외한다. 원문 링크의 실제 접속 여부는 검사하지 않는다.
- `service.py`는 `GET /api/housing-policies/library`에 사용자 조건, 주소, 인증 토큰을 보내지 않는다.
  `SPRING_UNAVAILABLE` 또는 `SPRING_TIMEOUT`이면 Spring 실행 상태와 주소를 먼저 확인한다.

## 마루 v1 대화에서 사용하기

기존 마루 실행 환경에서 서버를 시작하기 전에 아래 옵션을 켠다. 단독 명령은 이 설정 없이 동작한다.

```powershell
$env:MARU_POLICY_ENABLED = "1"
```

기본 앱은 v1 대화에서 “정책 분석” 요청을 받으면 사용자 여정의 `selectedId`에 해당하는 집을 찾는다.
저장된 `address`에서 행정구역까지만 읽고, 추출이 어려우면 `waiting`으로 보류한다.
주소의 진위나 계약 사실을 확인하는 절차는 없다. 외부에서 레지스트리를 주입하면 해당 설정이 우선한다.
기존 Spring 채팅 화면의 v1 전환은 별도 작업이다.

테스트는 Spring 응답을 가상으로 구성하고 임시 SQLite를 사용한다.

```powershell
.\.venv\Scripts\python.exe -m pytest -q tests/test_policy_agent.py
```

## 총괄에서 통합 정책 검색 켜기

먼저 `maru-ai`에서 다음 테스트를 실행한다. 계정, Elasticsearch, Ollama 없이
테스트용 Spring 응답으로 실제 FastAPI 라우트와 정책 어댑터를 확인할 수 있다.

```powershell
.\.venv\Scripts\python.exe -m pytest -q -p no:cacheprovider tests/test_coordinator_search.py
```

### 프론트 없이 총괄 서버와 정책 에이전트 확인하기

`maru-ai`에서 아래 한 줄을 실행한다. 기존 8000번 서버와 별개로 현재 코드의 Uvicorn을
빈 로컬 포트에 띄우고 검사가 끝나면 종료한다. 로그인 토큰이나 서비스 설정은 필요 없다.

```powershell
.\.venv\Scripts\python.exe scripts\policy_coordinator_smoke.py
```

7개 항목에 `PASS`가 표시되면 `unified` 모드의 총괄 대화와 선택 매물 API에서 같은 정책 목록과
근거를 확인한 것이다. Spring 응답은 테스트용이고 대화는 임시 SQLite에 저장한다.
온통청년 지역 대조에는 저장소 통합본에 있는 서울 정책 `20261021005400214208`과
부평구 정책 `20260406005400212413`을 사용한다. 데이터 갱신으로 이 ID가 사라지면 테스트 예제도 갱신한다.
실행 중인 8000번 서버, 실제 사용자 계정, Elasticsearch와 Qwen은 이 검사 범위에 포함되지 않는다.

### 기존 총괄 서버에 적용하기

기존 [총괄 실행 환경](../README.md#실행-및-제한)의 `MARU_SERVICE_TOKEN`, `MARU_STATE_DB`,
`MARU_SPRING_ORIGIN`을 유지한다. FastAPI를 실행하는 PowerShell에서 아래 설정 후 서버를 재시작한다.

```powershell
$env:MARU_POLICY_ENABLED = "1"
$env:MARU_POLICY_MODE = "unified"
.\.venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8000
```

| MARU_POLICY_MODE | 동작 |
| --- | --- |
| `basic` 또는 미설정 | 기존 정책 추천을 유지한다. |
| `unified` | 선택 매물의 계약 유형을 사용하고 온통청년 정책의 시군구 코드를 대조한다. 검색 서버 없이 후보를 확인할 때 쓴다. |
| `search` | LH와 온통청년 근거를 검색하고 후보 순서를 조정한다. Elasticsearch와 Ollama의 BGE-M3가 필요하다. |
| `qwen` | `search`에 Qwen의 근거 선택과 안내 초안을 추가한다. 한 줄짜리 원문은 직접 표시할 수 있다. |

통합 모드에서는 저장소의 `ai_policy/data/processed/merged_policies.json`과
`backend/src/main/resources/regional-candidates.json`으로 온통청년 지역을 대조한다.
추가 검색에는 FastAPI 호스트의 `policy_agent/elastic_client.py`에 설정된 서버, 인증서, 색인과
서버 환경변수 `MARU_ELASTIC_PASSWORD`가 필요하다. 팀원 PC의 localhost는 각자 자기 PC를 가리킨다.
비밀번호와 로그인 토큰은 코드, 프론트 환경변수, 커밋에 넣지 않는다.

### 연결 확인

1. 로그인한 사용자가 이사 여정에서 예시가 아닌 매물을 선택해 저장한다.
2. 선택 매물 분석은 Spring의 `POST /api/my/maru/policies/selected-home`에
   `{"selectedId":"저장한 매물 ID"}`를 보낸다. Spring이 내부 요청의 `selected_id`로 변환한다.
   총괄 채팅에서는 “이 집 정책 분석”으로 같은 정책 어댑터를 호출한다.
3. 선택 매물 응답의 `policies`와 채팅 응답의 `data.policies`에서 정책 ID, `checks`, `evidence`를 확인한다.
   `search`와 `qwen`에서는 공간이 있으면 `checks`에 LH 쪽수나 온통청년 원문을 추가한다.
   검색 결과만으로 신청 자격이나 월 지원액을 확정하지 않는다.

`app/main.py`에서 등록한 `policy_agent/service.py`가 `coordinator_search.py`를 통해
`unified_policy_search.recommend()`와 `unified()`를 호출한다. 총괄이 본인 조건과 선택 매물을
전달하므로 CLI의 로그인 입력과 추가 질문은 실행하지 않는다. LH 계층은 전달된 나이로만 우선 분류한다.
기존 LH 공고별 질문 API는 별도 경로를 유지한다.

총괄의 에이전트 제한은 8초다. 정책 어댑터는 자료실 조회 시간을 포함해 7초까지 추가 검색을 기다린다.
추가 검색이 늦거나 인증서·비밀번호가 없으면 이미 선별한 자료실 후보를 반환한다.
Spring 자료실 자체를 읽지 못했을 때는 기존 오류 처리를 따른다.
