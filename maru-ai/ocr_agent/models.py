"""서류 분석의 입력 조건과 결과 형식."""
from typing import Annotated, Literal

from pydantic import Field, field_validator

from app.orchestration.schema import Schema, Text, redact_identifiers


class Document(Schema):
    id: Text
    content_type: Literal["application/pdf", "image/png", "image/jpeg"]
    size: Annotated[int, Field(strict=True, gt=0, le=10 * 1024 * 1024)]
    checklist_stage: Literal["PRE_CONTRACT", "CONTRACT", "POST_CONTRACT", "CUSTOM_POLICY"] | None = None
    item_id: Text | None = None
    detailed_analysis_allowed: bool = Field(default=False, strict=True)

    @classmethod
    def from_spring(cls, item: dict) -> "Document":
        # 파일명이나 판독 원문은 대화 상태에 복사하지 않는다.
        progress = item.get("progress") or {}
        return cls(
            id=item["fileId"], content_type=item["contentType"], size=item["size"],
            checklist_stage=progress.get("stage"), item_id=progress.get("itemId"),
            detailed_analysis_allowed=(
                progress.get("detailedAnalysisAllowed") is True
                and progress.get("classificationStatus") == "COMPLETED"
                and progress.get("ocrStatus") == "COMPLETED"
                and (progress.get("stage"), progress.get("itemId"), progress.get("documentTypeCode")) in {
                    ("CONTRACT", "2", "LEASE_CONTRACT"),
                    ("PRE_CONTRACT", "registry", "REAL_ESTATE_REGISTER"),
                    ("PRE_CONTRACT", "building", "BUILDING_REGISTER"),
                }
            ),
        )

    def can_analyze(self) -> bool:
        return bool(self.item_id and self.detailed_analysis_allowed
                    and self.checklist_stage in ("PRE_CONTRACT", "CONTRACT"))


class DocumentResult(Schema):
    summary: Annotated[str, Field(max_length=1500)]
    warnings: Annotated[list[Text], Field(max_length=20)] = Field(default_factory=list)
    checks: Annotated[list[Text], Field(max_length=20)] = Field(default_factory=list)

    @field_validator("summary", "warnings", "checks")
    @classmethod
    def redact_identifiers(cls, value):
        return redact_identifiers(value) if isinstance(value, str) else [redact_identifiers(item) for item in value]


class RiskFinding(Schema):
    ruleId: Text
    topic: Text
    level: Literal["NORMAL", "CAUTION", "HIGH_RISK", "UNKNOWN"]
    missing: list[Text]
    start: int | None = None
    end: int | None = None
    page: int | None = None
    line: int | None = None
    observed: Text | None = None
    suggestion: Text | None = None


class RiskResult(DocumentResult):
    findings: Annotated[list[RiskFinding], Field(max_length=20)] = Field(default_factory=list)
    partial: bool = False
