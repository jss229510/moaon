# MOAON 서류 분석 에이전트

이 폴더는 판독된 서류 정보를 바탕으로 계약 전·계약 단계의 분석을 담당한다. 계약서 특약 추론은 여기에서 관리하고 학습 코드와 합성 데이터는 별도 실험 폴더에서 관리한다.

## 팀원용 H200 연결 방법

팀원은 [Connect-LeaseApi.ps1](Connect-LeaseApi.ps1)로 **공용 API 상태를 먼저 확인**한다. 꺼져 있을 때만 직접 시작하고, 이미 실행 중이면 자기 PC에서 연결한다. 공용 모델은 Qwen3-8B와 2차 LoRA를 사용한다. 팀 공용 Ollama 포트(`11702`)는 사용하지 않는다.

1. WireGuard를 켜고 Windows PowerShell 5.1 이상에서 저장소 최상위 폴더를 연다. VS Code의 SSH 원격 터미널 대신 **내 PC의 PowerShell**을 쓴다.
2. 처음에는 `ssh H200_Server`로 학원에서 안내한 서버와 계정을 확인하고 `exit`로 나온다. 스크립트는 호스트 키가 확인되어 있고 비밀번호 입력 없이 접속할 수 있는 Windows OpenSSH 설정을 사용한다.
3. 아래 명령으로 H200의 상태를 조회한다. 이 단계에서는 GPU에 모델을 올리거나 로컬 터널을 열지 않는다.

```powershell
Set-Location .\maru-ai
.\ocr_agent\Connect-LeaseApi.ps1 -Action Status
```

4. 출력의 **H200 lease API**를 기준으로 하나만 선택한다. `Local tunnel`은 현재 PowerShell 창에서 연 연결만 표시한다.

| H200 상태 | 의미 | 다음 명령 |
|---|---|---|
| `READY` | 공용 API가 요청에 응답한다. | `.\ocr_agent\Connect-LeaseApi.ps1 -Action Connect` |
| `STOPPED` | 공용 API가 꺼져 있다. | `.\ocr_agent\Connect-LeaseApi.ps1 -Action Start` |
| `STARTING` | 실행 잠금이 유지되고 있으나 아직 응답하지 않는다. | 잠시 후 `-Action Status`로 다시 확인하고 `READY`가 되면 연결한다. |

옵션을 생략하면 `Connect`로 동작한다. **공용 API를 시작하는 명령은 `Start`뿐이다.** 실행 요청을 수락하면 `LAUNCHED`가 표시된다. 이미 실행 중이라면 해당 프로세스를 사용한다. 로딩 중이면 약 4분 동안 준비 상태를 확인한 뒤 자동으로 연결한다. 대기 시간이 지나도 서버를 중지하거나 재시작하지 않는다.

`Connected to lease API via http://127.0.0.1:19123. Authentication checked.`가 나오면 연결된 상태다. 빈 JSON을 보내 인증 전 401, 인증 후 422를 확인한다. 이 검사는 계약서 전송이나 추론을 수행하지 않는다. `Start`로 모델을 올리면 공용 API가 종료될 때까지 GPU 메모리를 사용한다.

5. **같은 PowerShell 창에서** 에이전트를 사용하는 Python 프로그램을 실행한다. 스크립트는 현재 세션의 `MOAON_LEASE_API_ORIGIN`과 `MOAON_LEASE_API_TOKEN`을 설정한다. 다른 터미널이나 이미 실행 중인 프로그램에는 반영되지 않는다. 마루 가상환경이 준비되어 있다면 아래 명령으로 설정을 읽을 수 있는지 확인한다.

```powershell
.\.venv\Scripts\python.exe -c "from ocr_agent.inference import LeaseInferenceClient; LeaseInferenceClient.from_env(); print('Client ready')"
```

6. 작업을 마치면 이 창에서 실행한 클라이언트를 종료하고 터널을 해제한 뒤 WireGuard를 끈다.

```powershell
.\ocr_agent\Connect-LeaseApi.ps1 -Action Disconnect
```

같은 창에서 `Connect`를 다시 실행하면 기존 터널을 재사용해 인증을 확인한다. `Disconnect`는 이 창의 터널과 환경변수만 정리한다. H200의 추론 프로그램과 다른 팀원의 연결은 유지된다. **팀원용 스크립트에는 공용 종료 명령이 없다.** 모두 작업을 마치면 담당자가 기존 운영 도구로 API를 종료한다. 같은 리눅스 계정의 사용자는 서버 파일에 동일한 권한을 가진다. 토큰을 출력하거나 채팅, Git, 로그, `.env`에 복사하지 않는다.

| 증상 | 확인할 내용 |
|---|---|
| `SSH failed` | WireGuard와 `ssh H200_Server` 접속, 호스트 키, SSH 키 인증을 확인한다. |
| `Port 19123 is busy` | 다른 터널은 유지하고 `.\ocr_agent\Connect-LeaseApi.ps1 -LocalPort 19124`로 빈 포트를 사용한다. |
| `Shared API state unknown` | 상태 조회에 실패했다. 배포 경로, 권한, 응답을 확인한다. 꺼졌다고 간주하지 않는다. |
| `API startup failed` 또는 `STARTING` 지속 | 반복 실행을 피하고 담당자에게 GPU 할당과 서버의 `api.log` 확인을 요청한다. |
| `Lease API or authentication check failed` | `Status`로 확인한 뒤 `READY`일 때 다시 연결한다. 계속 실패하면 담당자에게 알린다. |
| `Local tunnel: none` | 이 창에서 연 터널이 없다. 공용 API가 `READY`라면 `Connect`를 실행한다. |

연결 성공은 독립 API의 인증까지 확인한 결과다. 마루 채팅창에서 계약서 분석을 자동 호출하는 작업은 남아 있다.

## 에이전트 구성

| 위치 | 역할 |
|---|---|
| [models.py](models.py) | 분석에 필요한 서류 메타데이터, 상세 분석 허용 조건, 요약·위험·확인 사항의 결과 형식 |
| [service.py](service.py) | 사용자가 보유한 서류 선택, 분석 대상과 판독 결과 참조 확인, 상세 분석 요청 |
| [tests](tests) | 허용 범위와 판독 결과 참조를 검증하는 테스트 |

## 백엔드와 연결하는 방식

1. [백엔드 OCR 엔진](../../backend/document-ocr/read.mjs)이 PDF·사진을 텍스트로 변환하고 계약 정보를 추출해 마스킹 열람본을 만든다. [Spring](../../backend/src/main/java/com/housing/domain/document/service/DocumentDraftService.java)이 사용자 확인과 재인식을 처리한다. 설치 방법은 [백엔드 실행 안내](../../backend/README.md)에 있다.
2. [마루 조율 코드](../app/orchestration/service.py)는 OCR 단계가 성공하면 분석에 사용할 결과 참조를 확인한다. 계약 후·맞춤정책 또는 분석이 허용되지 않은 서류는 이 단계에서 종료한다.
3. `analyze_document`는 허용된 서류와 `ocr_artifact_id`가 있는 경우에만 `Agent.DOCUMENT`에 요청한다. 에이전트에서 원본 파일을 다시 판독하지 않는다.

현재 마루 기본 레지스트리에는 판독 결과 조회와 계약 분석을 위한 실제 어댑터가 등록되지 않았다. 모델이 사용자 확인과 개인정보 검증을 거친 텍스트를 받으려면 참조에 해당하는 결과를 소유권과 함께 검증하고 조회하는 연동이 필요하다. 원본, 마스킹 전 전문, 모델 가중치는 Git에 넣지 않는다.

## 계약서 입력 변환

[`convert_lease`](converter.py)는 Spring의 `LocalContractFileController.UploadedFile` 응답 한 건을 사용한다. 호출자는 소유권을 확인한 동일 사용자의 서류 목록에서 선택한 `Document`와 그 서류의 최신 확정 결과를 전달한다. 클라이언트가 직접 보낸 상태값을 신뢰하지 않는다.

```python
from datetime import date
from ocr_agent.converter import convert_lease

converted = convert_lease(uploaded_file, document=selected_document, as_of=date(2026, 12, 29))
payloads = converted.model_inputs()  # 특약 묶음별 moaon-io-1 입력
requests = converted.messages()     # 각 원소는 system, user 두 메시지
```

- 분석 기준일은 호출자가 정한다. 학습 시 사용한 [계약서 지시문과 후보 목록](lease_prompt.py)을 그대로 사용한다. 정답, 검수용 checks, 파일명, 사용자 ID, 수정 요청은 보내지 않는다.
- 특약은 번호와 줄바꿈을 기준으로 나누고 이어지는 문장 및 명시적인 예외를 같은 요청에 둔다. 떨어진 조항 사이의 의미 관계까지 추론하지는 않는다. 근거 번호는 요청마다 E1부터 시작하므로 응답을 합칠 때 요청 순번과 함께 참조한다.
- 특약이 없으면 요청 목록은 비어 있고 금액·기간은 `converted.lease`에 남는다. 미확인 서류, 모순된 계약 정보, 식별자 의심 문구는 `LeaseConversionError`로 중단한다. 오류나 빈 목록을 안전 판정으로 해석하지 않는다.
- 이 함수는 원본을 읽거나 모델을 호출하지 않는다. 특약 필터는 Spring의 개인정보 검사를 보완한다. 변환 입력과 메시지를 로그나 대화 상태에 남기지 않는다.

## 계약서 추론 API

[서버](api_server.py)는 `POST /v1/lease/analyze`에서 Bearer 인증 후 `converted.model_inputs()`의 원소 한 개를 JSON으로 받는다. 시스템 지시문은 서버가 구성한다. [응답 검사](risk_analyzer.py)는 서버와 마루 양쪽에서 실행한다. `findings` 한 건에 포함된 규칙, 근거 번호, 출처와 추가 확인 항목이 허용 범위에 있는지 검사한다. 판정 자체의 정확도는 별도로 평가해야 한다.

### H200 배포 구성 (담당자용)

1. 본인 전용 경로의 `ocr_agent/`에 `__init__.py`, `api_server.py`, `converter.py`, `lease_prompt.py`, `risk_analyzer.py`, `qwen_runtime.py`를 같은 버전으로 둔다. 서버에는 마루 공용 코드와 Spring 설정이 필요 없다.
2. 학습이 끝난 뒤 할당된 MIG 하나가 보이는 환경에서 실행한다. 학원에서 지정한 `CUDA_VISIBLE_DEVICES`는 유지한다. [모델 로더](qwen_runtime.py)는 PyTorch, Transformers, PEFT, Accelerate, bitsandbytes, safetensors를 사용한다. 해당 환경에 FastAPI, Pydantic 2, Uvicorn도 필요하다.
3. `MOAON_LEASE_MODEL_DIR`은 로컬 Qwen3-8B 폴더로, `MOAON_LEASE_ADAPTER_DIR`은 평가 후 선택한 LoRA 어댑터 폴더로 지정한다. `MOAON_LEASE_API_TOKEN`은 양쪽에 동일한 전용 난수 문자열을 환경변수로 설정한다. 영문, 숫자, 점, 밑줄, 물결표, 하이픈을 조합한 32~256자를 허용한다. 토큰은 Git과 로그에 남기지 않는다.
4. H200에 Python 3와 `~/moaon-h200-*/moaon-h200-v1/lease_api_v2`에 해당하는 배포 경로 한 곳이 필요하다. `Start`는 기존 `launch.sh`를 백그라운드에서 실행한다. 이 실행기는 할당된 MIG와 모델 파일을 확인하고 `serve.py`에서 Uvicorn을 Unix 소켓 `api.sock`에 연결한다. 인증에는 서버의 `api.token` 파일(64자)을 사용한다.
5. 상태 확인은 소켓 파일이 남아 있어도 실제 HTTP 응답과 실행 잠금을 검사한다. 팀원이 동시에 시작할 때는 배포 폴더의 잠금으로 실행 준비가 겹치지 않게 하며, 기존 서버의 `api.lock`도 유지한다. 서버 실행기와 가중치는 팀원 PC에 내려받을 필요가 없다.

### 마루에서 호출할 때

연결된 터미널에서 시작한 마루 프로세스가 환경변수를 읽어 `127.0.0.1:<로컬포트>`로 요청하면 SSH가 H200의 `api.sock`에 전달한다.

```python
from ocr_agent.inference import LeaseInferenceClient
from ocr_agent.service import analyze_confirmed_lease

# 소유권과 최신 확정 결과를 확인한 비동기 호출부에서 사용한다.
result = await analyze_confirmed_lease(
    uploaded_file, document=selected_document, as_of=analysis_date,
    client=LeaseInferenceClient.from_env(),
)
```

[호출 코드](inference.py)는 최대 20개 특약 묶음을 순서대로 처리한다. 서버가 이미 추론 중이면 503으로 응답한다. 자동 재시도는 없고 응답 읽기 제한은 90초, 전체 작업은 300초다. 중간 오류가 발생하면 부분 판정을 폐기한다.

## 계약서 분석을 백그라운드에서 실행하기

[LeaseJobs](jobs.py)는 마루 프로세스 안에서 호출하는 파이썬 모듈이다. 공용 에이전트의 8초 제한 안에서는 작업만 접수하고, 이후에 작업 번호로 상태를 조회하는 용도다. 현재 마루 공용 라우터, Spring과 채팅 화면에는 연결하지 않았다.

```python
from ocr_agent.jobs import LeaseJobs
from ocr_agent.inference import LeaseInferenceClient

# 마루 시작 시 이벤트 루프 하나당 한 번 생성해 요청 간에 공유한다.
jobs = LeaseJobs(LeaseInferenceClient.from_env())

# 접수 요청에서 Spring 인증과 파일 소유권을 확인하고 최신 확정 결과를 읽어 온다.
ticket = jobs.submit(owner=principal.owner, document=selected_document,
                     upload=uploaded_file, as_of=analysis_date)

# 별도 조회 요청에서 사용자를 다시 인증하고 해당 사용자 소유의 최신 서류를 조회한다.
reply = jobs.get(ticket.job_id, owner=principal.owner, document=current_document)

# 앱 종료 시에만 호출한다.
await jobs.aclose()
```

- 접수와 조회 시 사용자 ID나 서류의 권한 정보를 브라우저가 보낸 값으로 채우지 않는다. 모듈 내부에서는 Spring 인증을 수행하지 않는다.
- `PROCESSING`은 대기 또는 분석 중이다. `COMPLETED`이면 `result`의 요약, 주의 사항, 확인 항목을 사용한다. `FAILED`이면 판정 없이 `message`만 표시한다. 조회는 작업을 다시 시작하지 않는다.
- 사용자당 한 작업, 전체 실행·대기 합계 네 작업을 허용한다. 진행 중에 같은 사용자가 같은 서류와 동일한 분석 입력으로 다시 요청하면 기존 번호를 반환한다. 단일 GPU에서 순서대로 처리하며 대기를 포함해 최대 300초가 지나면 실패 처리한다.
- 완료 또는 실패 후 10분간 결과를 메모리에서 조회할 수 있다. 그동안 신규 작업을 포함해 최대 128건을 보관한다. 서버를 다시 시작하면 작업과 결과가 사라진다. 이 방식은 단일 프로세스 발표 환경용이다.

## 테스트

`maru-ai`에서 프로젝트 Python 환경으로 `python -m pytest -q ocr_agent/tests tests/test_orchestration.py`를 실행한다. 백엔드의 실제 OCR과 보관 흐름은 [서류 통합 테스트](../../backend/src/test/java/com/housing/domain/document/service/DocumentArchiveTest.java)에서 별도로 확인한다.
