from typing import Annotated, Literal

from pydantic import BaseModel, Field, StringConstraints, field_validator

Action = Literal["neighborhood", "house_compare", "ocr_review"]
Status = Literal["ok", "needs_input", "error"]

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
        unique = list(dict.fromkeys(ids))
        if len(unique) < 2:
            raise ValueError("비교할 집을 2개 이상 선택하세요")
        return unique


class OcrReviewPayload(BaseModel):
    document_id: Id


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