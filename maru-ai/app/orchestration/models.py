# 총괄 대화, 조건, 매물, 에이전트 입출력과 저장 상태의 계약을 정의한다.
from datetime import date, time
from enum import StrEnum
from typing import Annotated, Literal
from uuid import UUID

from pydantic import Field, HttpUrl, StringConstraints, field_validator, model_validator

from ocr_agent.models import Document, DocumentResult
from .broad_regions import normalize_broad_region
from .schema import Schema, Text, redact_identifiers

Money = Annotated[int, Field(strict=True, ge=0, le=1_000_000_000_000)]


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
    region: Text | None
    deposit_won: Money | None = None
    monthly_rent_won: Money | None = None
    maintenance_won: Money | None = None
    area_square_meters: Annotated[float, Field(gt=0, le=10000, allow_inf_nan=False)] | None = None
    # 출처를 알 수 없는 이전 자료는 None으로 남긴다. 실거래 사례는 현재 매물과 다르다.
    source_kind: Literal["SAMPLE", "RENTAL_TRANSACTION"] | None = None
    contract_date: date | None = None
    # 선택한 집의 계약 유형은 사용자가 희망하는 계약 유형과 다를 수 있다.
    lease_type: Literal["MONTHLY", "JEONSE"] | None = Field(default=None, exclude_if=lambda value: value is None)


class BroadRegion(Schema):
    # 온보딩의 시도·시군구만 보관하며 상세 주소나 좌표는 받지 않는다.
    sido: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=30, pattern=r"^[가-힣A-Za-z ]+$")]
    sigungu: Annotated[str, StringConstraints(strip_whitespace=True, max_length=50, pattern=r"^[가-힣A-Za-z ]*$")] = ""

    @model_validator(mode="after")
    def valid_region(self):
        # 임의의 상세 주소나 지역 목록에 없는 값은 후보에 실을 수 없다.
        if normalize_broad_region({"sido": self.sido, "sigungu": self.sigungu}) != self.model_dump():
            raise ValueError("Invalid broad region")
        return self


# Spring에서 확인한 사용자 정보와 보유 자료를 대화 맥락으로 묶는다.
class Context(Schema):
    """Snapshot resolved by Spring under the end user's credentials, never by an LLM."""
    conditions: Conditions = Field(default_factory=Conditions)
    work_region: BroadRegion | None = None
    target_regions: Annotated[list[BroadRegion], Field(max_length=5)] = Field(default_factory=list)
    room_types: Annotated[list[Literal["원룸", "1.5룸", "투룸"]], Field(max_length=3)] = Field(default_factory=list)
    income_consent: bool = False
    stage: Literal["before_journey", "explore", "policy", "contract"] = "before_journey"
    properties: Annotated[list[Property], Field(max_length=20)] = Field(default_factory=list)
    selected_property_id: Text | None = None
    documents: Annotated[list[Document], Field(max_length=50)] = Field(default_factory=list)
    # 좌표 변환은 신뢰할 수 있는 서비스가 담당하며 LLM이 좌표를 만들어서는 안 된다.
    workplace_coordinates_verified: bool = False

    @model_validator(mode="after")
    def unique_property_ids(self):
        ids = [home.id for home in self.properties]
        # ID가 중복되면 특정 매물이나 정책을 유일하게 선택할 수 없어 거부한다.
        if len(ids) != len(set(ids)):
            raise ValueError("Snapshot property IDs must be unique")
        return self


# 정책의 출처와 기준일을 검증하기 위한 근거다.
class Evidence(Schema):
    url: HttpUrl
    title: Annotated[str, Field(min_length=1, max_length=200)]
    as_of: date

    @model_validator(mode="after")
    def safe_source(self):
        # 근거 주소에는 HTTPS를 요구하고 주소에 자격증명을 담지 못하게 한다.
        if self.url.scheme != "https" or self.url.username or self.url.password:
            raise ValueError("Evidence needs a public HTTPS source")
        # 미래 날짜의 근거는 이미 확인한 자료로 사용할 수 없다.
        if self.as_of > date.today():
            raise ValueError("Evidence cannot be dated in the future")
        return self


class Candidate(Schema):
    region: Text
    properties: Annotated[list[Property], Field(max_length=10)] = Field(default_factory=list)


class Recommendation(Schema):
    candidates: Annotated[list[Candidate], Field(max_length=10)]

    @model_validator(mode="after")
    def property_regions_required(self):
        # 추천 매물의 실제 지역이 없으면 지역 검증을 수행할 수 없다.
        if any(home.region is None for candidate in self.candidates for home in candidate.properties):
            raise ValueError("Recommended property region is required")
        return self


# Java COMMUTE DTO와 지역 후보 표시에 필요한 필드를 정의한다.
Latitude = Annotated[float, Field(ge=-90, le=90, allow_inf_nan=False)]
Longitude = Annotated[float, Field(ge=-180, le=180, allow_inf_nan=False)]
PositiveCount = Annotated[int, Field(strict=True, gt=0)]
TurnCommuteLimit = Annotated[PositiveCount, Field(le=2_147_483_647)]
TransportMode = Literal["CAR", "BUS_ONLY", "SUBWAY_ONLY", "TRANSIT"]
NonnegativeCount = Annotated[int, Field(strict=True, ge=0)]
WorkplaceName = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]
SearchAreaCode = Annotated[str, StringConstraints(pattern=r"^(ALL|[0-9]{2}|[0-9]{5}|[0-9]{10})$")]


class CommuteConditions(Schema):
    workplaceName: WorkplaceName
    workplaceLatitude: Latitude
    workplaceLongitude: Longitude
    mode: TransportMode
    maxCommuteMinutes: PositiveCount | None = None
    maxStraightLineDistanceMeters: PositiveCount | None = None
    arriveBy: time | None = None
    searchAreaCode: SearchAreaCode | None = None

    @model_validator(mode="after")
    def require_commute_limit(self):
        # 통근 시간과 거리 중 하나는 있어야 검색 범위를 정할 수 있다.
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
        # 지원 가능이나 금액을 제시할 때는 날짜가 있는 근거를 요구한다.
        if (self.eligibility == "eligible" or self.monthly_support_won or self.one_time_support_won) and not self.evidence:
            raise ValueError("Policy claims need dated source evidence")
        # 월 지원액의 적용 기간이 없으면 총 지원액을 해석할 수 없어 거부한다.
        if self.monthly_support_won and self.support_months is None:
            raise ValueError("Monthly support needs its duration")
        return self


class PolicyResult(Schema):
    policies: Annotated[list[Policy], Field(max_length=20)]

    @model_validator(mode="after")
    def unique_policy_ids(self):
        # 정책 ID는 선택과 조합의 기준이므로 같은 ID가 여러 번 오면
        # 서로 다른 결과를 하나로 착각하거나 지원액을 중복 계산할 수 있다.
        ids = [policy.id for policy in self.policies]
        # ID가 중복되면 특정 매물이나 정책을 유일하게 선택할 수 없어 거부한다.
        if len(ids) != len(set(ids)):
            raise ValueError("Duplicate policy IDs are not allowed")
        return self


ArtifactId = Annotated[str, StringConstraints(pattern=r"^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$")]


class OcrResult(Schema):
    artifact_id: ArtifactId
    pages: Annotated[int, Field(strict=True, ge=1, le=100)]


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
        # 동일한 매물 ID를 두 번 선택하거나 비교 결과에 반복하지 못하게 한다.
        if len(value) != len(set(value)):
            raise ValueError("Comparison property IDs must be unique")
        return value


RESULT_MODELS = {
    Agent.NEIGHBORHOOD: Recommendation, Agent.PROPERTY: Recommendation,
    Agent.POLICY: PolicyResult, Agent.OCR: OcrResult,
    Agent.DOCUMENT: DocumentResult, Agent.MANAGEMENT: ManagementResult,
    Agent.COMPARE: ComparisonResult,
}


# 화면에서 확정한 근무지 이름과 좌표를 검증해 통근 검색에 사용한다.
class WorkplaceSelection(Schema):
    workplaceName: WorkplaceName
    workplaceLatitude: Annotated[Latitude, Field(strict=True)]
    workplaceLongitude: Annotated[Longitude, Field(strict=True)]
    searchAreaCode: SearchAreaCode | None = None


# 사용자 요청과 에이전트 간 입출력 형식을 정의한다.
class SearchCriteria(Schema):
    region: str | None = Field(default=None, max_length=80)
    rent_manwon: int | None = Field(default=None, ge=0, le=1000000)
    deposit_manwon: int | None = Field(default=None, ge=0, le=10000000)
    workplace: str | None = Field(default=None, max_length=100)
    commute_mode: Literal["자차", "지하철", "버스", "버스+지하철"] | None = None
    commute_minutes: int | None = Field(default=None, ge=1, le=1440)


ExcludedTopics = Annotated[list[Annotated[str, Field(min_length=1, max_length=40)]], Field(max_length=12)]


class JourneyHandoff(Schema):
    search_criteria: SearchCriteria | None = Field(default=None, exclude_if=lambda v: v is None)
    user_request: str | None = Field(default=None, max_length=500, exclude_if=lambda v: v is None)
    excluded_topics: ExcludedTopics = Field(default_factory=list, exclude_if=lambda v: not v)
    policy_topic: str | None = Field(default=None, max_length=40, exclude_if=lambda v: v is None)
    topic_required: bool = Field(default=False, exclude_if=lambda v: not v)
    # 선택 요청은 ID만 받는다. 금액과 지역은 저장된 1단계 응답에서 복원한다.
    selected_id: Text | None = None
    offer_request_id: UUID | None = None

    @model_validator(mode="after")
    def require_offer_reference(self):
        if (self.selected_id is None) != (self.offer_request_id is None):
            raise ValueError("Select a listing from a specific search")
        return self


class SavedHomeSelection(Schema):
    workflow_id: UUID | None = Field(default=None, exclude_if=lambda v: v is None)
    user_request: str | None = Field(default=None, max_length=500, exclude_if=lambda v: v is None)
    excluded_topics: ExcludedTopics = Field(default_factory=list, exclude_if=lambda v: not v)
    policy_topic: str | None = Field(default=None, max_length=40, exclude_if=lambda v: v is None)
    topic_required: bool = Field(default=False, exclude_if=lambda v: not v)
    selected_id: Text


class SavedHomePolicies(PolicyResult):
    selected_property: Property


class Turn(Schema):
    journey: JourneyHandoff | None = Field(default=None, exclude_if=lambda value: value is None)
    request_id: UUID
    expected_revision: Annotated[int, Field(strict=True, ge=0)]
    message: Annotated[str, StringConstraints(min_length=1, max_length=2000, strip_whitespace=True)]
    document_id: Text | None = None
    property_ids: Annotated[list[Text], Field(max_length=3)] = Field(default_factory=list)
    condition_decision: Literal["confirm", "cancel"] | None = None
    refresh: bool = False
    # Preserve the serialized shape of turns used for existing idempotency receipts.
    workplaceSelection: WorkplaceSelection | None = Field(default=None, exclude_if=lambda value: value is None)
    transportMode: TransportMode | None = Field(default=None, exclude_if=lambda value: value is None)
    maxCommuteMinutes: TurnCommuteLimit | None = Field(default=None, exclude_if=lambda value: value is None)
    maxStraightLineDistanceMeters: TurnCommuteLimit | None = Field(default=None, exclude_if=lambda value: value is None)

    @field_validator("property_ids")
    @classmethod
    def unique_property_ids(cls, value):
        # 동일한 매물 ID를 두 번 선택하거나 비교 결과에 반복하지 못하게 한다.
        if len(value) != len(set(value)):
            raise ValueError("Comparison property IDs must be unique")
        return value


# 총괄이 하위 에이전트에 보내는 최소 조건과 선택 자료의 공통 계약이다.
class FirstStageHousingConditions(Schema):
    deposit_won: Money | None = None
    monthly_rent_won: Money | None = None
    lease_type: Literal["MONTHLY", "JEONSE"] | None = None
    room_types: Annotated[list[Literal["원룸", "1.5룸", "투룸"]], Field(max_length=3)] = Field(default_factory=list)
    target_regions: Annotated[list[BroadRegion], Field(max_length=5)] = Field(default_factory=list)


class FirstStagePreparation(Schema):
    status: Literal["ready", "needs_input"]
    # 근무 지역 자체만 출발 후보로 사용한다. 인접성·통근 적합성은 추측하지 않는다.
    candidates: Annotated[list[BroadRegion], Field(max_length=1)]
    candidate_basis: Literal["work_region"] = "work_region"
    housing_conditions: FirstStageHousingConditions
    missing_fields: list[Literal["work_region"]]


class AgentCall(Schema):
    search_criteria: SearchCriteria | None = Field(default=None, exclude_if=lambda v: v is None)
    user_request: str | None = Field(default=None, max_length=500, exclude_if=lambda v: v is None)
    excluded_topics: ExcludedTopics = Field(default_factory=list, exclude_if=lambda v: not v)
    policy_topic: str | None = Field(default=None, max_length=40, exclude_if=lambda v: v is None)
    topic_required: bool = Field(default=False, exclude_if=lambda v: not v)
    preparation: FirstStagePreparation | None = Field(default=None, exclude_if=lambda value: value is None)
    request_id: UUID
    conversation_id: UUID
    condition_version: int
    agent: Agent
    conditions: Conditions
    property: Property | None = None
    properties: list[Property] = Field(default_factory=list)
    document: Document | None = None
    ocr_artifact_id: ArtifactId | None = None
    intent: Intent


# 응답 문맥은 원래 요청과 대조하고, 결과 내용은 담당 에이전트 모델로 다시 검사한다.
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


# Spring과 화면에 전달할 처리 상태, 결과, 추가 질문을 묶는다.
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


# 입력 지문과 어댑터 버전으로 동일한 조건의 유효 결과만 재사용한다.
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
    journey_search_id: UUID | None = None
    journey_offer_region: str | None = None
    journey_offers: CachedResult | None = None
    result_cache: dict[str, CachedResult] = Field(default_factory=dict)
    summary: Annotated[str, Field(max_length=1000)] = ""
