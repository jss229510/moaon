# MOAON 서류 분석 에이전트

이 폴더는 판독된 서류 정보를 바탕으로 계약 전·계약 단계의 분석을 담당한다. 계약서 특약 추론은 여기에서 관리하고 학습 코드와 합성 데이터는 별도 실험 폴더에서 관리한다.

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

### H200에서 실행할 때

1. 본인 전용 경로의 `ocr_agent/`에 `__init__.py`, `api_server.py`, `converter.py`, `lease_prompt.py`, `risk_analyzer.py`, `qwen_runtime.py`를 같은 버전으로 둔다. 서버에는 마루 공용 코드와 Spring 설정이 필요 없다.
2. 학습이 끝난 뒤 할당된 MIG 하나가 보이는 환경에서 실행한다. 학원에서 지정한 `CUDA_VISIBLE_DEVICES`는 유지한다. [모델 로더](qwen_runtime.py)는 PyTorch, Transformers, PEFT, Accelerate, bitsandbytes, safetensors를 사용한다. 해당 환경에 FastAPI, Pydantic 2, Uvicorn도 필요하다.
3. `MOAON_LEASE_MODEL_DIR`은 로컬 Qwen3-8B 폴더로, `MOAON_LEASE_ADAPTER_DIR`은 평가 후 선택한 LoRA 어댑터 폴더로 지정한다. `MOAON_LEASE_API_TOKEN`은 양쪽에 동일한 전용 난수 문자열을 환경변수로 설정한다. 영문, 숫자, 점, 밑줄, 물결표, 하이픈을 조합한 32~256자를 허용한다. 토큰은 Git과 로그에 남기지 않는다.
4. 학원에서 별도로 승인받은 서버 포트를 `PORT`에 지정하고 `ocr_agent/`의 상위 디렉터리에서 실행한다. 팀 공용 Ollama 포트는 사용하지 않는다.

```bash
export HF_HUB_OFFLINE=1
python -m uvicorn ocr_agent.api_server:create_app --factory --host 127.0.0.1 --port "${PORT:?PORT required}" --workers 1 --no-access-log
```

### 마루에서 호출할 때

로컬 PC에서 아래 두 포트 자리를 실제 번호로 바꿔 SSH 터널을 유지한다. 마루 프로세스에는 `MOAON_LEASE_API_ORIGIN=http://127.0.0.1:<로컬포트>`와 위 전용 토큰을 설정한다.

```text
ssh -N -o ExitOnForwardFailure=yes -L 127.0.0.1:<로컬포트>:127.0.0.1:<서버포트> H200_Server
```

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
