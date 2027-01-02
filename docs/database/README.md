# 서류 보관과 검토 이력

2026-12-21 기준. 새 DB에서는 [schema.sql](../../backend/database/postgresql/schema.sql)을 한 번 실행한다. 서류와 체크리스트는 생성 시점부터 최종 구조이며, 기존 28개 테이블과 관리자 1개, 도보 거리 2개를 포함해 총 31개다.

- 기존 데이터를 유지하고 document_reviews에 review_summary 컬럼이 남아 있는 환경에서만 [서류 변경 SQL](../../backend/database/postgresql/20261221_document_archive.sql)을 검토한다. 기존 요약 값이 있으면 자동 전환을 중단한다. recognition_result가 이미 있으면 다시 실행하지 않는다.
- 개발용 데이터를 모두 지우고 처음부터 만들 때는 [백업과 초기화 절차](../../backend/README.md#기존-db-유지-또는-초기화)를 따른다. reset.sql은 프로젝트 테이블과 데이터를 삭제한 뒤 schema.sql을 실행한다.

## 적용한 변경

| 테이블 | 컬럼 | 자료형 | 용도 |
|---|---|---|---|
| document_reviews | document_type | varchar(40) | 서버가 판별한 서류 종류. 불확실하면 UNKNOWN |
| document_reviews | masked_file | bytea | 사용자 확인을 거친 마스킹 열람용 PDF |
| document_reviews | previous_document_id | bigint | 수정 계약서에서 직전 계약서를 참조 |
| checklist_items | analysis_status | varchar(20) | 용도별 상세 분석 상태 |
| checklist_items | analysis_result | jsonb | 용도별 상세 분석 결과와 수정 반영 근거 |
| document_reviews | recognition_result | jsonb | 기존 review_summary를 이름과 자료형을 바꿔 사용 |

추가한 컬럼은 5개다. 사용자별 검토 진행 상황은 기존 review_status에 둔다. OCR 재시도마다 행을 만들지 않는다. 별도 마스킹 상태 컬럼도 두지 않는다.

```mermaid
erDiagram
    users ||--o{ document_reviews : owns
    document_reviews o|--o| document_reviews : revises
    document_reviews ||--o{ checklist_items : supports
    users ||--o{ user_states : saves
```

## 업로드부터 재조회까지

1. [검토 세션](../../backend/src/main/java/com/housing/domain/document/service/DocumentDraftService.java)은 원본을 요청 중 메모리에서 처리한다. 재인식할 때는 브라우저가 같은 파일을 다시 전송하고 서버가 사용자와 파일 해시를 대조한다. 세션 유효 시간은 15분이며 최초 판독 후 3회까지 재시도할 수 있다. 취소하거나 확인하면 세션을 제거한다.
2. [로컬 판독기](../../backend/document-ocr/read.mjs)는 원본 이미지, 서명, 숨은 텍스트, 첨부 파일을 복사하지 않는다. 인식한 텍스트 중 허용된 줄만 새 PDF에 그린다. 일부 금액은 계좌 정보와 분리해서 표시한다. 마스킹 누락과 과도한 가림이 가능하므로 사용자가 전체 페이지를 확인한다. 잘못 가려진 파일은 저장하지 않는다.
3. [확인 및 저장](../../backend/src/main/java/com/housing/domain/document/service/DocumentFileService.java) 시 검증한 값은 recognition_result.fields에, 확인 여부와 판독 회차, 수정한 필드명은 verification에 기록한다. 빈 값은 null, 명시한 0원은 0이다. 직접 수정해도 PDF 자체는 바뀌지 않는다. 원본 파일명, OCR 전문, 수정 전 입력값은 신규 보관 데이터에 넣지 않는다.
4. DB는 PDF 바이트 수와 file_size 일치, 최대 10 MiB, 확인 표시를 검사한다. 개인정보 탐지는 애플리케이션에서 처리한다. 본인 계정으로 다시 로그인하면 서류함 및 마이페이지의 계약 관리 화면에서 마스킹본을 내려받을 수 있다.
5. 최신 계약서에서 수정 요청 메모를 남기면 REVISION_REQUESTED가 된다. 상대방에게 전송되지 않는다. 수정본은 별도 행에 보관한다. 복합 외래 키로 소유자를 대조하고 한 문서에는 후속 문서를 하나만 연결한다. 연결된 계약서는 최신본부터 삭제할 수 있다.

## 체크리스트와 분석

- 준비 체크와 현재 용도 연결은 user_states의 documents에 있는 _checks, _fileTypes를 사용한다. 용도가 있는 서류를 확인 저장할 때 checklist_items를 만들고 계약서 분석 결과를 해당 항목에 저장한다. 이후 화면에서 바꾼 모든 연결을 checklist_items로 동기화하지는 않는다.
- 상세 분석 시 소유자, 단일 연결, 단계, 판독 근거를 다시 확인한다. 계약 단계의 임대차계약서 요약은 사용자의 별도 요청으로만 실행한다. 수정본은 이전 요청 메모 및 전후 확정값을 함께 비교한다. 수정본 특약과 인용문이 맞지 않으면 확인 필요로 표시한다.
- [통합 테스트](../../backend/src/test/java/com/housing/domain/document/service/DocumentArchiveTest.java)는 별도 PostgreSQL에서 실행한다. 환경 변수 MOAON_SYNTHETIC_LEASE_0008에 합성 계약서 lease-0008의 contract.pdf 경로를 지정하면 실제 판독과 재로그인 후 다운로드까지 검사한다.

### 마루에서 임대차계약서 분석 결과 조회

계약 단계에 연결된 임대차계약서의 기존 `checklist_items` 행을 사용한다. 같은 `document_review_id`와 `item_type = 'LEASE_AGREEMENT'`인 행에 `analysis_result`와 `analysis_status = 'COMPLETED'`를 함께 갱신한다. 금액에는 원 또는 만 원 등 단위를 포함한다. 아래는 가상 예시다.

```json
{
  "deposit": "1,000만 원",
  "monthlyRent": "55만 원",
  "period": "2027년 3월 1일부터 2029년 2월 28일까지",
  "warnings": [{"message": "수리비 부담 범위를 확인하세요.", "evidence": "수리 비용은 별도 합의한다."}],
  "revision": null,
  "revisionEvidence": null
}
```

요약 문장 `summary`와 문자열 배열 `warnings`, `checks`도 표시할 수 있다. 알 수 없는 값은 `null`로 두고 원본 파일이나 개인정보를 포함하지 않는다. 문서 판독·분류와 연결 정보는 기존 업로드 절차를 따른다. 마루는 질문할 때마다 `GET /api/my/contract-files`에서 본인의 완료된 문서를 찾고 `GET /api/my/contract-files/{fileId}/analysis`로 선택한 한 건을 읽는다. 직접 체크한 상태나 임시 위험 분석 작업만으로는 저장 결과가 생기지 않는다.

## 새 환경 확인

관리자 테이블과 도보 거리 테이블은 빈 상태로 생성된다. 계정, 지역 데이터와 도보 거리 결과를 SQL에 포함하지 않는다. 관리자 로그인이 필요하면 [백엔드 설정](../../backend/README.md#새-환경-구성)에 따라 계정을 만든다.
