# MOAON 서류 분석 에이전트

이 폴더는 판독된 서류 정보를 바탕으로 계약 전·계약 단계의 분석을 담당한다. 임대차계약서, 등기부등본, 건축물대장의 추론을 여기에서 관리하고 학습 코드와 합성 데이터는 별도 실험 폴더에서 관리한다.

## 팀원과 배포 서버의 공통 사용 방법

기존 터널을 사용했다면 해당 PowerShell 창을 닫고 최신 코드로 새 터미널에서 마루를 실행한다. 팀원 PC와 배포 서버 모두 요청 시 자동으로 연결한다.

1. 마루를 실행하는 환경에서 WireGuard와 `H200_Server` SSH 연결을 준비한다. 호스트 키 확인과 비대화식 SSH 인증이 필요하다. 웹사이트 방문자는 별도 설정이 필요 없다.
2. 팀원은 로컬 VS Code에서 `maru-ai` 폴더의 PowerShell을 열고 기존 방식으로 마루를 실행한다. 배포 환경에서도 동일하게 `LeaseInferenceClient.from_env()`를 사용한다. 모드 환경변수, 로컬 포트, 토큰 복사는 필요 없다.
3. 확정 서류에 분석할 근거가 있을 때 서류 한 건당 SSH 세션 하나를 연다. H200의 실행 상태와 잠금을 확인하고 꺼져 있을 때만 모델을 시작한다. 인증 후 근거 묶음을 차례로 전달하며 토큰은 H200에 남는다. 로딩 대기 최대 약 4분을 포함해 전체 작업 제한은 300초다.
4. 분석 후 SSH 연결을 해제한다. 마지막 분석 또는 예열로부터 30분이 지나면 10초 간격으로 종료 가능 여부를 확인한다. 추론 중이거나 처리 대기 중인 API 요청, 자동 SSH 세션이 있으면 종료를 보류한다. 해당 Uvicorn 프로세스만 종료한다.

연결 실패 시 다음 분석 요청에서 다시 연결한다. 이미 제출한 근거의 자동 재전송은 없다. 여러 마루 프로세스에서 동시에 요청하면 503이 반환될 수 있다. 마루 채팅창의 자동 호출 연동은 별도 작업이다.

### OCR 결과 확인 중 자동 예열

Spring에서 마스킹된 초안이 준비되면 [DocumentModelWarmup](../../backend/src/main/java/com/housing/domain/document/service/DocumentModelWarmup.java)이 별도 스레드에서 H200의 `lease_control.py Warmup`을 호출한다. **Spring 실행 계정**에서도 WireGuard와 `H200_Server` 비대화식 SSH 접속이 가능해야 한다. 같은 PC에서 같은 계정으로 Spring과 마루를 실행하면 기존 설정을 사용한다.

- 임대차계약서, 등기부등본, 건축물대장으로 분류된 경우만 예열한다. 선택한 체크리스트가 있으면 계약 단계 계약서 또는 계약 전 해당 서류와 일치해야 한다. 분류 보류, 일반 서류, 계약 후 확정일자 증빙은 제외한다.
- SSH에 전달하는 것은 고정 명령뿐이다. 문서, 판독 내용, 사용자 정보는 보내지 않는다. 사용자가 취소해도 팀 공용 모델은 기존 유휴 종료 정책을 따른다.
- Spring 프로세스 하나당 예열은 한 번에 하나만 실행한다. 성공 후 5분, 실패 후 30초 동안 추가 호출을 생략한다. 연결을 포함해 최대 270초까지 기다리는 작업은 OCR 응답이나 저장을 막지 않는다. 예열 실패 시에도 확정 후 분석 요청에서는 기존 자동 연결을 시도한다.
- 기본값은 켜짐이다. Spring 실행 환경에서 `app.document.warmup-enabled=false`로 비활성화할 수 있다. 일반 테스트는 실제 H200에 접속하지 않는다. 실제 예열 검증은 `MOAON_TEST_H200_WARMUP=true`로 설정한 뒤 `DocumentModelWarmupTest`를 실행한다.

### 선택 사항인 상태 확인과 발표 준비

로컬 VS Code의 `maru-ai` 폴더 PowerShell에서 실행한다.

```powershell
.\ocr_agent\Connect-LeaseApi.ps1 -Action Status
```

상태만 확인한다. 인수를 생략해도 동일하다. `STOPPED`는 다음 요청을 기다리는 정상 상태일 수 있다.

```powershell
.\ocr_agent\Connect-LeaseApi.ps1 -Action Warmup
```

발표 직전에 사용한다. 자동 분석과 같은 방식으로 모델을 준비한다. 인증된 예열 요청은 계약서 전송이나 추론 없이 유휴 시간을 30분으로 갱신한다. 상태 조회는 유휴 시간을 갱신하지 않는다.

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

현재 서류 화면에서 직접 시작하는 분석은 아래의 비동기 API를 사용한다. 마루 대화용 기본 레지스트리에는 판독 결과 조회와 서류 분석 어댑터가 아직 등록되지 않았다. 대화에서 실행하려면 요청과 작업 번호를 연결하고 결과를 조회하는 연동이 필요하다. 원본, 마스킹 전 전문, 모델 가중치는 Git에 넣지 않는다.

## 계약 전 서류 입력 변환

Spring의 확정 응답 및 소유자 목록에서 `progress`와 `verification.confirmed`를 검증한 뒤 `convert_document`로 변환한다. 임대차계약서는 기존 `fields`, 계약 전 두 서류는 상위 `observations` 배열을 사용한다. 확정 전 초안과 일반 서류에는 이 배열을 노출하지 않는다. 기존 저장본에 근거가 없으면 재업로드가 필요하다. 과거 DB 데이터와 테이블은 수정하지 않는다.

| 체크리스트 | 문서 코드 | 입력 근거 |
|---|---|---|
| CONTRACT / 2 | LEASE_CONTRACT | 계약 정보 및 특약 묶음 |
| PRE_CONTRACT / registry | REAL_ESTATE_REGISTER | 권리, 채권최고액, 말소 등 허용 문구와 쪽·줄 |
| PRE_CONTRACT / building | BUILDING_REGISTER | 용도, 위반 지정과 시정·해제 문구 및 쪽·줄 |

- [표 판독](../../backend/document-ocr/property-layout.mjs)은 각 쪽에서 열 제목을 찾고 인쇄 글자 높이와 이웃 순위 간격으로 행을 구분한다. 좌표·표 원문은 저장하거나 모델에 보내지 않는다. Spring은 확정 시 허용한 문구와 위치, 검증된 `detail`만 기존 JSON에 넣는다.
- [계약 전 입력](property_input.py)은 등기 순위와 접수일을 `entry`로, 첫 면의 위반 표시와 변동일이 있는 지정·해제 내역을 `building`으로 전달한다. 주용도는 용도 문구와 정해진 보충 문장으로 구분한다. 표 제목이나 날짜가 불명확한 경우와 기존 저장본은 허용 문구(`mention`)로도 검토할 수 있다.
- 근저당권 말소 후보는 을구에서 설정 순위와 말소 대상이 각각 유일하며 기재 순서와 일자가 맞을 때만 묶는다. 분석 기준일을 넘긴 날짜는 연결에서 제외한다. 채권최고액은 실제 채무액으로 간주하지 않는다. 이름·주소·자유 입력은 받지 않는다.
- 말소 대상을 추정하거나 금액을 더하지 않는다. 위반 지정과 해제가 같은 사건인지, 해당 호실의 실제 용도가 무엇인지, 등기상 권리자와 계약 상대가 일치하는지는 별도 확인이 필요하다. 대조 정보가 필요한 건축물대장 동일성 판정은 생성하지 않는다.
- 근거가 비었거나 제목만 있으면 추론을 생략한다. 가처분·전세권설정·임차권등기는 원문 확인을 안내한다. 모델의 위험 등급은 해당 문구에 관한 검토 신호이며 서류 전체의 안전 판정으로 사용하지 않는다.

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

## 서류 공통 추론 API

[서버](api_server.py)는 `POST /v1/lease/analyze`에서 Bearer 인증 후 `converted.model_inputs()`의 원소 한 개를 JSON으로 받는다. 시스템 지시문은 서버가 구성한다. [응답 검사](risk_analyzer.py)는 서버와 마루 양쪽에서 실행한다. `findings` 한 건에 포함된 규칙, 근거 번호, 출처와 추가 확인 항목이 허용 범위에 있는지 검사한다. 판정 자체의 정확도는 별도로 평가해야 한다.

### H200 배포 구성 (담당자용)

1. 본인 전용 경로의 `ocr_agent/`에 `__init__.py`, `api_server.py`, `lease_control.py`, `property_input.py`, `converter.py`, `lease_prompt.py`, `risk_analyzer.py`, `qwen_runtime.py`를 같은 버전으로 둔다. 서버에는 마루 공용 코드와 Spring 설정이 필요 없다.
2. 학습이 끝난 뒤 할당된 MIG 하나가 보이는 환경에서 실행한다. 학원에서 지정한 `CUDA_VISIBLE_DEVICES`는 유지한다. [모델 로더](qwen_runtime.py)는 PyTorch, Transformers, PEFT, Accelerate, bitsandbytes, safetensors를 사용한다. 해당 환경에 FastAPI, Pydantic 2, Uvicorn도 필요하다.
3. `MOAON_LEASE_MODEL_DIR`은 로컬 Qwen3-8B 폴더로, `MOAON_LEASE_ADAPTER_DIR`은 평가 후 선택한 LoRA 어댑터 폴더로 지정한다. H200 서버에서만 `MOAON_LEASE_API_TOKEN`을 `api.token`과 일치시킨다. 토큰은 Git과 로그에 남기지 않는다.
4. H200에 Python 3와 `~/moaon-h200-*/moaon-h200-v1/lease_api_v2`에 해당하는 배포 경로 한 곳이 필요하다. 자동 제어기는 기존 `launch.sh`를 백그라운드에서 실행한다. 이 실행기는 할당된 MIG와 모델 파일을 확인하고 `serve.py`에서 Uvicorn을 Unix 소켓 `api.sock`에 연결한다. 인증에는 서버의 `api.token` 파일(64자)을 사용한다.
5. 학원 허용과 팀 작업 종료를 확인한 뒤 담당자가 기존 수동 프로세스를 정리하고 배포 폴더에 `allow-on-demand` 빈 파일을 둔다. `launch.sh`는 `MOAON_LEASE_MANAGED=1`을 전달하고 `serve.py`는 같은 폴더에서 자동 재시작 없이 Uvicorn 프로세스 하나를 실행해야 한다. 전환 후 예열, 분석, 유휴 종료, 재시작을 확인한다. 파일을 제거하면 새 자동 요청이 차단된다.
6. 상태 확인은 소켓 파일이 남아 있어도 실제 HTTP 응답과 실행 잠금을 검사한다. 팀원이 동시에 시작할 때는 배포 폴더의 잠금으로 실행 준비가 겹치지 않게 하며, 기존 서버의 `api.lock`도 유지한다. 서버 실행기와 가중치는 팀원 PC에 내려받을 필요가 없다.

### 마루에서 호출할 때

기본 클라이언트는 SSH를 통해 H200의 `lease_control.py`를 호출하며 이 프로그램이 `api.sock`으로 요청을 전달한다.

```python
from ocr_agent.inference import LeaseInferenceClient
from ocr_agent.service import analyze_confirmed_document

# 소유권과 최신 확정 결과를 확인한 비동기 호출부에서 사용한다.
result = await analyze_confirmed_document(
    uploaded_file, document=selected_document, as_of=analysis_date,
    client=LeaseInferenceClient.from_env(),
)
```

[호출 코드](inference.py)는 최대 20개 근거 묶음을 순서대로 처리한다. 서버가 이미 추론 중이면 503으로 응답한다. 자동 재시도는 없고 응답 읽기 제한은 90초, 전체 작업은 300초다. 중간 오류가 발생하면 부분 판정을 폐기한다.

## 서류 분석을 백그라운드에서 실행하기

[LeaseJobs](jobs.py)는 마루 프로세스 안에서 실행된다. [전용 라우터](routes.py)를 기존 마루 앱에 등록했다. Spring과 서류 검토 화면은 접수와 조회를 각각 요청한다. 총괄 AI의 대화 흐름은 아직 이 API를 자동 호출하지 않는다.

### 저장 서류 선택 및 분석

1. 기존 방식으로 Spring과 마루를 실행한다. 두 서버의 `MARU_SERVICE_TOKEN`은 같은 32자 이상 값이어야 한다. Spring의 `MARU_COORDINATOR_PORT` 기본값은 8000이고 마루의 `MARU_SPRING_ORIGIN`은 로컬 Spring 주소로 지정한다. 예를 들어 `http://127.0.0.1:8080`을 사용한다. 마루는 단일 워커로 실행한다.
2. 서류 검토 화면의 계약 전 단계에서 등기부등본 또는 건축물대장을 선택한다. 계약 시 단계에서는 임대차계약서를 선택한다. 해당 항목과 일치하고 OCR을 확인·저장한 파일만 후보에 포함된다. 직접 체크나 파일명만으로는 분석할 수 없다.
3. 새 서류는 마스킹본과 인식값을 확인한다. 분석 대상이면 ‘저장 및 분석’ 또는 ‘저장만’을 선택한다. ‘저장 및 분석’은 저장 응답에서 파일 ID·분류·확인 상태를 검증한 뒤 자체 모델에 접수한다. 일반 서류는 ‘확인 및 저장’으로 끝난다.
4. 여러 건은 선택한 서류만 화면에서 차례로 접수한다. 순서를 기다리는 동안 서류 화면을 유지한다. 이미 접수한 작업은 화면을 닫아도 Spring이 결과를 확인해 저장한다. 마루 대화창에서는 완료 후 저장된 결과를 자동으로 읽는다. 조회 실패 시 ‘결과 다시 조회’는 분석을 다시 실행하지 않는다.
5. 기존 서류는 한 건이면 미리 선택되고 여러 건이면 사용자가 직접 고른다. ‘위험 분석 시작’으로 나중에 분석하거나 저장된 결과를 조회할 수 있다. 재분석은 사용자가 별도로 요청한다.

### 서류 담당자와 마루의 조회 규격

마루 홈과 계약 화면에서 저장된 결과를 물으면 아래 읽기 전용 경로를 사용한다.

```text
마루 채팅 → Spring /api/my/maru/contract-files
          → Python 총괄 /internal/ai/v1/contract-files
          → Spring /api/users/me 본인 확인
          → Spring /api/my/contract-files → PostgreSQL
```

- 채팅 경로는 목록, `/checklist-status`, `/{fileId}/analysis`만 GET으로 제공한다. 공용 대화 맥락 조회와 매물·정책 경로에는 추가 호출이 없다. 총괄 설정에 `MARU_STATE_DB`가 필요하며, 이 조회 결과를 대화 이력에 기록하지 않는다.
- “서류 분류 결과 보여줘”, “국세랑 지방세 준비됐어?”, “등기부등본 분석 결과 알려줘”로 확인한다. 같은 종류로 분석된 파일이 여러 개면 사용자가 선택한 파일만 조회한다. 계약 화면의 준비 현황은 대화창을 열 때 다시 읽는다.
- 서류 질문 구분과 응답 문장은 화면에서 규칙으로 처리한다. 저장된 결과 조회는 H200이나 OpenAI를 호출하지 않는다. 새 분석은 서류 화면에서 실행한다.

모든 경로는 로그인한 사용자 본인만 조회할 수 있다. 기본 경로는 `/api/my/contract-files`이다.

| 메서드와 하위 경로 | 동작 |
|---|---|
| `GET /` (기본 경로) | 서류 목록과 분류 결과, `progress.analysisStatus` 및 자체 분석 작업이 있는 파일의 `risk`를 조회한다. |
| `GET /checklist-status` | 직접 체크와 OCR 일치 여부를 함께 계산한다. 국세·지방세는 `taxParts.nationalTax`와 `taxParts.localTax`로 각각 안내하고 합계는 `items.tax` 한 건으로 센다. |
| `POST /{fileId}/risk-jobs/{requestId}` | UUID로 접수한다. 계약서는 선택적으로 `userRequest`와 `excludedTopics`를 보낼 수 있다. |
| `GET /{fileId}/risk-jobs/{jobId}` | 가장 최근 자체 분석의 진행 상황과 DB에 저장된 결과를 읽는다. |
| `GET /{fileId}/analysis` | 최신 전체 분석을 읽는다. 자체 분석이 없으면 기존 계약서 요약을 제공한다. |
| `GET /{fileId}/analysis?source=risk` | 자체 AI의 전체 분석만 읽는다. `source=partial`은 최근 범위 한정 분석, `source=summary`는 기존 OpenAI 계약서 요약·수정본 비교다. 해당 결과가 없으면 404다. |

- 일반 서류는 분류와 준비 여부만 안내한다. `VERIFIED`는 서류 종류가 일치한다는 의미다. `MANUAL`은 직접 체크, `NEEDS_REVIEW`는 추가 확인, `EMPTY`는 미준비다.
- 임대차계약서(2), 등기부등본(registry), 건축물대장(building)만 상세 분석한다. 계약서와 확정일자 공유 시 계약서가 기본 용도이며 확정일자 완료는 직접 확인한다.
- 전체 결과는 `checklist_items.analysis_result`에 JSON 객체로 저장한다. `source=OCR_AGENT`인 결과의 공통 필드는 `documentTypeCode`, `documentType`, `partial`, `summary`, `warnings[]`, `checks[]`, `findings[]`이다. 경고에는 `message`, `evidence`와 선택적 `suggestion`이 있다. 수정 요청 예시는 모델이 분류한 주제의 점검 항목을 이용해 만든다. `UNKNOWN`과 근거 부족을 안전으로 해석하지 않는다.
- 전체 계약서는 `deposit`, `monthlyRent`, `maintenanceFee`, `monthlyTotal`, `period`, `leaseType`을 추가한다. 금액은 원 단위 문자열이다. 월세와 관리비가 모두 확인돼야 합계를 표시하며 `null`과 `0원`을 구분한다. 두 부동산 서류에는 검증된 `observations`와 쪽·줄 근거가 있다.
- 기존 요약 및 부분 분석은 `document_reviews.recognition_result`에서 각각 `openAiSummary`, `partialRisk`로 구분한다. 그중 최근 결과를 종류별로 보관한다. 전체 분석을 다시 실행하거나 실패해도 마지막 성공 결과는 유지한다. `risk.status`는 최근 시도 상태이며 `risk.full`, `risk.partial`, `risk.summary`는 조회 가능한 결과 유무다. 처리 중일 때만 `risk.jobId`를 제공한다.
- Spring에서 마루의 `/internal/ai/v1/ocr/{fileId}/risk-jobs/{id}`로 접수·조회한다. 마루는 사용자 인증으로 Spring의 `/{fileId}/risk-input`을 매번 확인하고 접수 시에만 `evidence=true`를 붙인다. 특약 인용은 모델 응답에 원문을 싣지 않고 서버가 확인본의 문자 위치를 대조해 구성한다.
- 실행 중 Spring이나 마루를 재시작하면 작업이 중단될 수 있다. 기한을 넘긴 진행 상태는 실패로 표시하며 재시도할 수 있다. 이미 저장된 결과는 서버를 재시작해도 유지된다.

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
- 완료 또는 실패 후 10분간 결과를 메모리에서 조회할 수 있다. 그동안 신규 작업을 포함해 최대 128건을 보관한다. 마루를 재시작하면 이 임시 캐시만 사라진다. 이 방식은 단일 프로세스 발표 환경용이다.

## 테스트

`maru-ai`에서 프로젝트 Python 환경으로 `python -m pytest -q ocr_agent/tests tests/test_orchestration.py`를 실행한다. 백엔드의 실제 OCR과 보관 흐름은 [서류 통합 테스트](../../backend/src/test/java/com/housing/domain/document/service/DocumentArchiveTest.java)에서 별도로 확인한다.
