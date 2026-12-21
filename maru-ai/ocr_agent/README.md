# MOAON 서류 분석 에이전트

이 폴더는 판독된 서류 정보를 바탕으로 계약 전·계약 단계의 분석을 담당한다. 향후 계약 분석 모델의 학습과 추론 코드는 이 폴더에서 관리한다.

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

## 테스트

`maru-ai`에서 프로젝트 Python 환경으로 `python -m pytest -q ocr_agent/tests tests/test_orchestration.py`를 실행한다. 백엔드의 실제 OCR과 보관 흐름은 [서류 통합 테스트](../../backend/src/test/java/com/housing/domain/document/service/DocumentArchiveTest.java)에서 별도로 확인한다.
