"""계약서 추론 요청과 응답의 형식 및 요청 안에서의 근거 연결을 검사한다."""
import json
import re
from datetime import date
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

from .converter import LeaseFields, validate_clause_text
from .lease_prompt import LEASE_RULES

LEASE_PATH = "/v1/lease/analyze"
MAX_RESPONSE = 8192


def authorization(token: str) -> str:
    if not re.fullmatch(r"[A-Za-z0-9._~-]{32,256}", token):
        raise ValueError("INVALID_LEASE_API_TOKEN")
    return "Bearer " + token


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, hide_input_in_errors=True)


class Clause(_Strict):
    type: Literal["clause"]
    text: str = Field(min_length=1, max_length=3000, repr=False)
    ref: str


class LeaseRequest(_Strict):
    version: Literal["moaon-io-1"]
    criteria_version: Literal["1.0.0-draft"]
    stage: Literal["CONTRACT"]
    document_type: Literal["LEASE_CONTRACT"]
    as_of: str
    lease: LeaseFields = Field(repr=False)
    evidence: list[Clause] = Field(min_length=1, max_length=1200, repr=False)

    @model_validator(mode="after")
    def check_request(self):
        if date.fromisoformat(self.as_of).isoformat() != self.as_of:
            raise ValueError("INVALID_DATE")
        for index, clause in enumerate(self.evidence, 1):
            if clause.ref != f"E{index}" or not clause.text.strip():
                raise ValueError("INVALID_EVIDENCE")
        validate_clause_text("\n".join(c.text for c in self.evidence))
        return self


class Finding(_Strict):
    rule_id: str
    subject_ref: str
    level: Literal["NORMAL", "CAUTION", "HIGH_RISK", "UNKNOWN"]
    evidence_refs: list[str] = Field(min_length=1)
    reference_ids: list[str] = Field(min_length=1)
    missing_facts: list[int]

    @model_validator(mode="after")
    def check_rule(self):
        rule = LEASE_RULES.get(self.rule_id)
        if rule is None or self.subject_ref not in self.evidence_refs:
            raise ValueError("INVALID_RULE_OR_SUBJECT")
        for values in (self.evidence_refs, self.reference_ids, self.missing_facts):
            if len(set(values)) != len(values):
                raise ValueError("DUPLICATE_REFERENCE")
        if not set(self.reference_ids).issubset(rule["reference_pool"]):
            raise ValueError("INVALID_SOURCE")
        if (self.level == "UNKNOWN") != bool(self.missing_facts) or any(
            not 1 <= number <= len(rule["facts_to_check"]) for number in self.missing_facts
        ):
            raise ValueError("INVALID_MISSING_FACTS")
        return self


class _ModelOutput(_Strict):
    findings: list[Finding] = Field(min_length=1, max_length=1)


def _unique_keys(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError("DUPLICATE_KEY")
        result[key] = value
    return result


def parse_finding(raw: str | bytes, request: LeaseRequest) -> Finding:
    """모델 출력과 원격 API 응답에 같은 규칙을 적용한다. 오류를 NORMAL로 대체하지 않는다."""
    try:
        if not isinstance(raw, (bytes, str)) or len(raw) > MAX_RESPONSE:
            raise ValueError
        parsed = json.loads(raw, object_pairs_hook=_unique_keys)
        finding = _ModelOutput.model_validate(parsed).findings[0]
        if not set(finding.evidence_refs).issubset(c.ref for c in request.evidence):
            raise ValueError
        return finding
    except (ValueError, RecursionError):
        raise ValueError("INVALID_MODEL_OUTPUT") from None
