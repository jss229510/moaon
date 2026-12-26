# 그래프 노드 사이에서 공유하는 요청과 결과의 형태를 정의한다.
from typing import TypedDict
from app.schemas.contracts import Status

class MaruState(TypedDict, total =False):
    # 기존 그래프의 요청·검증·실행 결과를 노드 사이에 전달한다.
    action: str # 요청 종류
    payload: dict # 요청 입력
    status: Status # 처리 상태
    missing_fields: list[str] # 빠진 항목
    result: dict # 결과
    next_agent: str # 다음에 갈 곳
    error_code: str | None
