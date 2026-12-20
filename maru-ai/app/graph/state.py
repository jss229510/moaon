from typing import TypedDict
from app.schemas.contracts import Status

class MaruState(TypedDict, total =False):
    action: str # 주문한 것
    payload: dict # 세부 내용
    status: Status # 처리 상태
    missing_fields: list[str] # 빠진 항목
    result: dict # 결과
    next_agent: str # 다음에 갈 곳
    error_code: str | None
