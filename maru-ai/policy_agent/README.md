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
