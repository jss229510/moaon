from datetime import date, time
from enum import StrEnum
import re
from typing import Annotated, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, HttpUrl, StringConstraints, field_validator, model_validator

Text = Annotated[str, StringConstraints(min_length=1, max_length=128, strip_whitespace=True)]
Money = Annotated[int, Field(strict=True, ge=0, le=1_000_000_000_000)]


# 문서 결과에 포함된 민감한 식별 정보를 가린다.
def redact_identifiers(text):
    text = re.sub(r"(?<!\d)\d{6}[- ]?[1-8]\d{6}(?!\d)", "[주민등록번호 숨김]", text)
    return re.sub(r"(?<!\d)01[016789][- ]?\d{3,4}[- ]?\d{4}(?!\d)", "[전화번호 숨김]", text)


class Schema(BaseModel):
    model_config = ConfigDict(extra="forbid", validate_assignment=True)


class Intent(StrEnum):
    CHAT = "chat"
    CONDITIONS = "conditions"
    CHANGE_CONDITIONS = "change_conditions"
    NEIGHBORHOOD = "neighborhood"
    PROPERTY_SEARCH = "property_search"
    COMPARE = "compare"
    POLICY = "policy"
    DOCUMENT = "document"
    SCHEDULE = "schedule"
    NOTIFICATIONS = "notifications"
    PREVIOUS = "previous"
    HELP = "help"
    UNSUPPORTED = "unsupported"
    UNCLEAR = "unclear"


class Agent(StrEnum):
    NEIGHBORHOOD = "neighborhood"
    PROPERTY = "property_search"
    COMPARE = "house_compare"
    POLICY = "policy"
    OCR = "ocr"
    DOCUMENT = "document"
    MANAGEMENT = "management"


# 사용자의 주거 조건과 요청 해석 결과를 정의한다.
class Conditions(Schema):
    region: Text | None = None
    workplace: Text | None = None
    deposit_won: Money | None = None
    monthly_rent_won: Money | None = None
    income_won: Money | None = None
    income_basis: Literal["pre_tax", "post_tax"] | None = None
    age_years: Annotated[int, Field(strict=True, ge=0, le=120)] | None = None
    homeless: Literal["yes", "no"] | None = None
    lives_apart: Literal["yes", "no"] | None = None
    lease_type: Literal["MONTHLY", "JEONSE"] | None = None
    room_type: Literal["ONE_ROOM", "ONE_AND_HALF_ROOM", "TWO_ROOM"] | None = None
    max_commute_minutes: Annotated[int, Field(strict=True, ge=1, le=240)] | None = None
    transport_mode: Literal["CAR", "BUS_ONLY", "SUBWAY_ONLY", "TRANSIT"] | None = None
    move_date: date | None = None


class Interpretation(Schema):
    intent: Intent
    updates: Conditions = Field(default_factory=Conditions)


class Property(Schema):
    id: Text
    title: Annotated[str, Field(min_length=1, max_length=200)]
    region: Text
    deposit_won: Money | None = None
    monthly_rent_won: Money | None = None
    maintenance_won: Money | None = None
    area_square_meters: Annotated[float, Field(gt=0, le=10000, allow_inf_nan=False)] | None = None


class Document(Schema):
    id: Text
    content_type: Literal["application/pdf", "image/png", "image/jpeg"]
    size: Annotated[int, Field(strict=True, gt=0, le=10 * 1024 * 1024)]
    checklist_stage: Literal["PRE_CONTRACT", "CONTRACT", "POST_CONTRACT", "CUSTOM_POLICY"] | None = None
    item_id: Text | None = None
    detailed_analysis_allowed: bool = Field(default=False, strict=True)

    def can_analyze(self) -> bool:
        return bool(self.item_id and self.detailed_analysis_allowed
                    and self.checklist_stage in ("PRE_CONTRACT", "CONTRACT"))


# Spring에서 확인한 사용자 정보와 보유 자료를 대화 맥락으로 묶는다.
class Context(Schema):
    """Snapshot resolved by Spring under the end user's credentials, never by an LLM."""
    conditions: Conditions = Field(default_factory=Conditions)
    income_consent: bool = False
    stage: Literal["before_journey", "explore", "policy", "contract"] = "before_journey"
    properties: Annotated[list[Property], Field(max_length=20)] = Field(default_factory=list)
    selected_property_id: Text | None = None
    documents: Annotated[list[Document], Field(max_length=50)] = Field(default_factory=list)
    # 좌표 변환은 신뢰할 수 있는 서비스가 담당하며 LLM이 좌표를 만들어서는 안 된다.
    workplace_coordinates_verified: bool = False


# 정책의 출처와 기준일을 검증하기 위한 근거다.
class Evidence(Schema):
    url: HttpUrl
    title: Annotated[str, Field(min_length=1, max_length=200)]
    as_of: date

    @model_validator(mode="after")
    def safe_source(self):
        if self.url.scheme != "https" or self.url.username or self.url.password:
            raise ValueError("Evidence needs a public HTTPS source")
        if self.as_of > date.today():
            raise ValueError("Evidence cannot be dated in the future")
        return self


class Candidate(Schema):
    region: Text
    properties: Annotated[list[Property], Field(max_length=10)] = Field(default_factory=list)


class Recommendation(Schema):
    candidates: Annotated[list[Candidate], Field(max_length=10)]


# Java COMMUTE DTO와 지역 후보 표시에 필요한 필드를 정의한다.
Latitude = Annotated[float, Field(ge=-90, le=90, allow_inf_nan=False)]
Longitude = Annotated[float, Field(ge=-180, le=180, allow_inf_nan=False)]
PositiveCount = Annotated[int, Field(strict=True, gt=0)]
NonnegativeCount = Annotated[int, Field(strict=True, ge=0)]


class CommuteConditions(Schema):
    workplaceName: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]
    workplaceLatitude: Latitude
    workplaceLongitude: Longitude
    mode: Literal["CAR", "BUS_ONLY", "SUBWAY_ONLY", "TRANSIT"]
    maxCommuteMinutes: PositiveCount | None = None
    maxStraightLineDistanceMeters: PositiveCount | None = None
    arriveBy: time | None = None
    searchAreaCode: Annotated[str, StringConstraints(pattern=r"^(ALL|[0-9]{2}|[0-9]{5}|[0-9]{10})$")] | None = None

    @model_validator(mode="after")
    def require_commute_limit(self):
        if self.maxCommuteMinutes is None and self.maxStraightLineDistanceMeters is None:
            raise ValueError("A commute time or distance limit is required")
        return self


class CommuteRecommendationRequest(Schema):
    stage: Literal["COMMUTE"] = "COMMUTE"
    commute: CommuteConditions
    analysisId: UUID | None = None


class CommuteSummary(Schema):
    minutes: NonnegativeCount | None = None
    straightLineDistanceMeters: NonnegativeCount | None = None
    transfers: NonnegativeCount | None = None
    source: Literal["ROUTE_API", "RENTAL_TRANSACTIONS", "DEMO"] | None = None
    lookupStatus: Literal["AVAILABLE", "NO_ROUTE", "QUOTA_EXCEEDED", "UNAVAILABLE"]


class CommuteCandidate(Schema):
    regionCode: Text
    name: Text
    latitude: Latitude
    longitude: Longitude
    status: Literal["MATCHED", "NEEDS_REVIEW", "NOT_MATCHED"]
    commute: CommuteSummary


class CommuteRecommendation(Schema):
    stage: Literal["COMMUTE"]
    candidates: list[CommuteCandidate]


# 정책의 수혜 여부와 금액 등은 근거와 함께 검증한다.
class Policy(Schema):
    id: Text
    title: Annotated[str, Field(min_length=1, max_length=200)]
    eligibility: Literal["eligible", "needs_check", "ineligible"]
    monthly_support_won: Money | None = None
    support_months: Annotated[int, Field(strict=True, ge=1, le=120)] | None = None
    one_time_support_won: Money | None = None
    stacking: Literal["allowed", "exclusive", "unknown"] = "unknown"
    evidence: Annotated[list[Evidence], Field(max_length=10)] = Field(default_factory=list)
    checks: Annotated[list[Text], Field(max_length=10)] = Field(default_factory=list)

    @model_validator(mode="after")
    def evidence_for_claims(self):
        if (self.eligibility == "eligible" or self.monthly_support_won or self.one_time_support_won) and not self.evidence:
            raise ValueError("Policy claims need dated source evidence")
        if self.monthly_support_won and self.support_months is None:
            raise ValueError("Monthly support needs its duration")
        return self


class PolicyResult(Schema):
    policies: Annotated[list[Policy], Field(max_length=20)]


class OcrResult(Schema):
    artifact_id: Annotated[str, StringConstraints(pattern=r"^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$")]
    pages: Annotated[int, Field(strict=True, ge=1, le=100)]


class DocumentResult(Schema):
    summary: Annotated[str, Field(max_length=1500)]
    warnings: Annotated[list[Text], Field(max_length=20)] = Field(default_factory=list)
    checks: Annotated[list[Text], Field(max_length=20)] = Field(default_factory=list)

    @field_validator("summary", "warnings", "checks")
    @classmethod
    def redact_identifiers(cls, value):
        return redact_identifiers(value) if isinstance(value, str) else [redact_identifiers(item) for item in value]


class ManagementResult(Schema):
    """Proposals/queries only. No notification sending or service-data writes."""
    proposals: Annotated[list[Text], Field(max_length=20)]
    requires_confirmation: Literal[True] = True


# 비교 결과의 매물 ID는 중복되지 않아야 한다.
class ComparisonResult(Schema):
    property_ids: Annotated[list[Text], Field(min_length=2, max_length=3)]
    observations: Annotated[list[Text], Field(max_length=20)]

    @field_validator("property_ids")
    @classmethod
    def unique_property_ids(cls, value):
        if len(value) != len(set(value)):
            raise ValueError("Comparison property IDs must be unique")
        return value


RESULT_MODELS = {
    Agent.NEIGHBORHOOD: Recommendation, Agent.PROPERTY: Recommendation,
    Agent.POLICY: PolicyResult, Agent.OCR: OcrResult,
    Agent.DOCUMENT: DocumentResult, Agent.MANAGEMENT: ManagementResult,
    Agent.COMPARE: ComparisonResult,
}


# 사용자 요청과 에이전트 간 입출력 형식을 정의한다.
class Turn(Schema):
    request_id: UUID
    expected_revision: Annotated[int, Field(strict=True, ge=0)]
    message: Annotated[str, StringConstraints(min_length=1, max_length=2000, strip_whitespace=True)]
    document_id: Text | None = None
    property_ids: Annotated[list[Text], Field(max_length=3)] = Field(default_factory=list)
    condition_decision: Literal["confirm", "cancel"] | None = None
    refresh: bool = False

    @field_validator("property_ids")
    @classmethod
    def unique_property_ids(cls, value):
        if len(value) != len(set(value)):
            raise ValueError("Comparison property IDs must be unique")
        return value


class AgentCall(Schema):
    request_id: UUID
    conversation_id: UUID
    condition_version: int
    agent: Agent
    conditions: Conditions
    property: Property | None = None
    properties: list[Property] = Field(default_factory=list)
    document: Document | None = None
    ocr_artifact_id: Annotated[str, StringConstraints(pattern=r"^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$")] | None = None
    intent: Intent


class AgentReply(Schema):
    request_id: UUID
    conversation_id: UUID
    condition_version: int
    agent: Agent
    property_id: Text | None = None
    document_id: Text | None = None
    status: Literal["ok", "empty", "needs_input", "error"]
    data: dict = Field(default_factory=dict)
    missing_fields: Annotated[list[Text], Field(max_length=15)] = Field(default_factory=list)
    source_kind: Literal["real", "mock"] = "real"


class Reply(Schema):
    conversation_id: UUID
    request_id: UUID
    revision: int
    condition_version: int
    stage: str
    intent: Intent
    status: Literal["ok", "needs_input", "needs_confirmation", "waiting", "empty", "error", "stale"]
    message: str
    data: dict = Field(default_factory=dict)
    missing_fields: list[str] = Field(default_factory=list)
    error_code: str | None = None
    retryable: bool = False


class CachedResult(Schema):
    fingerprint: str
    agent: Agent
    data: dict
    created_at: float = 0
    adapter_versions: dict[str, str] = Field(default_factory=dict)


# 대화의 조건, 대기 작업, 버전과 재사용할 결과를 저장한다.
class Conversation(Schema):
    id: UUID
    revision: int = 0
    condition_version: int = 0
    conditions: Conditions = Field(default_factory=Conditions)
    pending_conditions: Conditions | None = None
    stage: str = "before_journey"
    context_fingerprint: str = ""
    properties_fingerprint: str = ""
    documents_fingerprint: str = ""
    spring_conditions_fingerprint: str = ""
    spring_conditions: Conditions = Field(default_factory=Conditions)
    pending_intent: Intent | None = None
    pending_document_id: Text | None = None
    pending_property_ids: Annotated[list[Text], Field(max_length=3)] = Field(default_factory=list)
    pending_missing_fields: Annotated[list[Text], Field(max_length=15)] = Field(default_factory=list)
    pending_refresh: bool = False
    result_cache: dict[str, CachedResult] = Field(default_factory=dict)
    summary: Annotated[str, Field(max_length=1000)] = ""
