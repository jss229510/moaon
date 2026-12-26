# 기존 그래프 API의 요청별 필수 입력과 응답 형태를 검증한다.
from typing import Annotated, Literal

from pydantic import BaseModel, Field, StringConstraints, field_validator

Action = Literal["neighborhood", "house_compare", "ocr_review"]
Status = Literal["ok", "needs_input", "error"]

# 기존 API의 금액은 음수가 아닌 정수, ID는 빈 문자열이 아니어야 한다.
Money = Annotated[int, Field(strict=True, ge=0)]
Id = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1)]


class NeighborhoodPayload(BaseModel):
    max_rent: Money
    max_deposit: Money


class HouseComparePayload(BaseModel):
    house_ids: list[Id]

    @field_validator("house_ids")
    @classmethod
    def at_least_two(cls, ids: list[str]) -> list[str]:
        # 중복을 제거한 뒤 서로 다른 매물이 둘 이상인지 확인한다.
        unique = list(dict.fromkeys(ids))
        # 중복을 제거한 뒤 서로 다른 매물 두 개가 있어야 비교할 수 있다.
        if len(unique) < 2:
            raise ValueError("비교할 집을 2개 이상 선택하세요")
        return unique


class OcrReviewPayload(BaseModel):
    document_id: Id


# 요청 종류별로 사용할 입력 검증 모델을 연결한다.
PAYLOAD_MODELS: dict[str, type[BaseModel]] = {
    "neighborhood": NeighborhoodPayload,
    "house_compare": HouseComparePayload,
    "ocr_review": OcrReviewPayload,
}


class RunRequest(BaseModel):
    action: Action
    payload: dict


class RunResponse(BaseModel):
    status: Status
    result: dict = Field(default_factory=dict)
    missing_fields: list[str] = Field(default_factory=list)
    error_code: str | None = None
