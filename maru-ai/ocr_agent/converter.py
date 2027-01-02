"""소유권 확인 후 조회한 Spring UploadedFile을 계약서 모델의 입력으로 변환한다."""
import json
import re
import unicodedata
from dataclasses import dataclass, replace
from datetime import date
from typing import TYPE_CHECKING, Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationError, field_validator, model_validator

from .lease_prompt import PROMPTS
from .property_input import ITEMS, PropertyConversion, group_observations

if TYPE_CHECKING:
    from .models import Document


class LeaseConversionError(ValueError):
    """판독 원문이나 내부 식별자를 오류에 넣지 않는다."""


Won = Annotated[int, Field(ge=0, le=999_999_999_999)]


class LeaseFields(BaseModel):
    """확인 후 저장된 원 단위 정수만 받는다. 누락과 명시적 0원을 구별한다."""

    model_config = ConfigDict(strict=True, frozen=True, extra="forbid", hide_input_in_errors=True)
    leaseType: Literal["JEONSE", "MONTHLY"] | None = None
    monthlyRentWon: Won | None = None
    depositWon: Won | None = None
    maintenanceFeeWon: Won | None = None
    startDate: str | None = None
    endDate: str | None = None

    @field_validator("startDate", "endDate")
    @classmethod
    def check_date(cls, value):
        if value is not None and date.fromisoformat(value).isoformat() != value:
            raise ValueError("invalid date")
        return value

    @model_validator(mode="after")
    def check_terms(self):
        if self.startDate and self.endDate and self.startDate >= self.endDate:
            raise ValueError("invalid term")
        if self.leaseType == "JEONSE" and self.monthlyRentWon not in (None, 0):
            raise ValueError("unexpected rent")
        if self.leaseType == "MONTHLY" and self.monthlyRentWon == 0:
            raise ValueError("invalid rent")
        return self


_LEASE_TOPICS = {
    "CONTRACT_001": ("수리", "수선", "보수공사", "하자", "고장", "교체"),
    "CONTRACT_002": ("원상복구", "원상회복", "훼손"),
    "CONTRACT_003": ("관리비", "월세", "사용료"),
    "CONTRACT_004": ("위약금", "손해배상"),
    "CONTRACT_005": ("보증금",),
    "CONTRACT_006": ("연체", "해지"),
    "CONTRACT_007": ("계약기간", "갱신"),
    "CONTRACT_008": ("면책", "사용불가"),
    "CONTRACT_009": ("중개보수", "중개수수료", "복비"),
    "CONTRACT_010": ("전입신고", "확정일자"),
}


def lease_topics(text: str) -> frozenset[str]:
    compact = "".join(text.split())
    return frozenset(rule for rule, terms in _LEASE_TOPICS.items() if any(term in compact for term in terms))


@dataclass(frozen=True, repr=False)
class LeaseConversion:
    as_of: date
    lease: LeaseFields
    groups: tuple[tuple[str, ...], ...]
    spans: tuple[tuple[tuple[int, int], ...], ...]
    included: frozenset[str] = frozenset()
    excluded: frozenset[str] = frozenset()

    def scoped(self, request, excluded_topics):
        excluded = frozenset().union(*(lease_topics(term) for term in excluded_topics))
        included = lease_topics(request or "") - excluded
        if not included and not excluded:
            return self
        def relevant(group):
            topics = lease_topics(" ".join(group))
            return bool(topics & included) if included else not topics or bool(topics - excluded)
        fields = self.lease.model_dump(exclude_unset=True)
        if "CONTRACT_005" in excluded:
            fields.pop("depositWon", None)
        indices = [i for i, group in enumerate(self.groups) if relevant(group)]
        return replace(self, lease=LeaseFields(**fields), groups=tuple(self.groups[i] for i in indices),
                       spans=tuple(self.spans[i] for i in indices),
                       included=included, excluded=excluded)

    def model_inputs(self) -> list[dict]:
        # 근거 번호는 학습 데이터와 동일하게 요청별로 E1부터 시작한다.
        return [
            {
                "version": "moaon-io-1",
                "criteria_version": "1.0.0-draft",
                "stage": "CONTRACT",
                "document_type": "LEASE_CONTRACT",
                "as_of": self.as_of.isoformat(),
                "lease": self.lease.model_dump(exclude_unset=True),
                "evidence": [
                    {"type": "clause", "text": text, "ref": f"E{i}"}
                    for i, text in enumerate(group, 1)
                ],
            }
            for group in self.groups
        ]

    def messages(self) -> list[list[dict[str, str]]]:
        return [lease_messages(item) for item in self.model_inputs()]


def lease_messages(item: dict) -> list[dict[str, str]]:
    return [
        {"role": "system", "content": PROMPTS[item["document_type"]]},
        {"role": "user", "content": json.dumps(item, ensure_ascii=False, separators=(",", ":"))},
    ]


_PRIVATE = re.compile(
    r"성명|생년|주소|소재지|계좌|연락처|서명|날인|인감|전화|주민번호|등록번호|여권번호|"
    r"예금주|수취인|명의자|이름|(?:임대인|임차인|중개사|대리인):|@|https?:|"
    r"\d+(?:동|호)|[가-힣]+(?:로|길)\d+|\d{2,}[-.]\d{2,}[-.]\d{3,}|"
    r"01[016789]-?\d{3,4}-?\d{4}|\d{6}-?[1-8]\d{6}|<\|",
    re.IGNORECASE,
)
_FEE = re.compile(r"(주차비|이용료|관리비|사용료)로(?=[1-9]\d{0,2}(?:,\d{3}){1,3}원(?:을|씩|이|의|에|[.,。]|$))")
_NAME = re.compile(
    r"(?:임대인|임차인|집주인|대리인|중개사)\s+(?!사전\s+승인)[가-힣]{2,4}(?:\s|$)|[가-힣]{2,4}\s*(?:님|씨)\b"
)
_NUMBER = re.compile(r"^\d{1,2}[.)](?!\d)\s*")
_INLINE = re.compile(r"(?:\s+|(?<=[다함음]\.))(?=\d{1,2}[.)]\s*[가-힣])")
_RELATED = re.compile(r"^(?:다만|단[,\s]|예외|단서|그러나|위\s*조항|전항|앞\s*항|이\s*경우|그럼에도)")


def validate_clause_text(raw: str) -> None:
    if not isinstance(raw, str) or len(raw) > 3000:
        raise LeaseConversionError("INVALID_CLAUSES")
    # 식별자 검사용 정규화 결과는 원문 근거에 덮어쓰지 않는다.
    normalized = unicodedata.normalize("NFKC", raw)
    if len(normalized) > 3000 or any(
        unicodedata.category(c) in {"Cf", "Cs", "Cc"} and c not in "\t\r\n" for c in normalized
    ):
        raise LeaseConversionError("INVALID_CLAUSES")
    # 원문 전체에서 먼저 검사한다. 줄이나 번호 경계로 식별 정보가 쪼개질 수 있다.
    compact = re.sub(r"\s+", "", normalized)
    if _PRIVATE.search(_FEE.sub(r"\1·", compact)) or _NAME.search(normalized):
        raise LeaseConversionError("UNSAFE_CLAUSES")
    digits = re.sub(r"\b\d{1,3}(?:,\d{3})+\s*원", "", normalized)
    if re.search(r"\d{7}", re.sub(r"[^\d\n]", "", digits)):
        raise LeaseConversionError("UNSAFE_CLAUSES")


def _clauses(raw: object) -> tuple[tuple[str, ...], ...]:
    if raw is None:
        return ()
    validate_clause_text(raw)
    groups: list[list[str]] = []
    for line in raw.splitlines():
        for part in _INLINE.split(line.strip()):
            if not part:
                continue
            clause = _NUMBER.sub("", part, count=1).strip()
            if not clause:
                raise LeaseConversionError("INVALID_CLAUSES")
            # 같은 번호의 여러 문장은 학습 때와 같이 서로 다른 근거로 한 요청에 둔다.
            sentences = re.split(r"(?<=\.)\s+(?=[가-힣])", clause)
            wrapped = groups and not _NUMBER.match(part) and not groups[-1][-1].endswith(
                (".", "。", "다", "음", "함")
            )
            if groups and (_RELATED.match(clause) or wrapped):
                groups[-1].extend(sentences)
            else:
                groups.append(sentences)
    return tuple(tuple(g) for g in groups)


def convert_document(upload: dict, *, document: "Document", as_of: date) -> LeaseConversion | PropertyConversion:
    """선택한 서류와 같은 소유자 범위에서 받은 확정 응답만 전달한다. DB 조회나 추론은 하지 않는다."""
    if type(as_of) is not date:
        raise LeaseConversionError("INVALID_AS_OF")
    if not isinstance(upload, dict) or upload.get("fileId") != document.id:
        raise LeaseConversionError("DOCUMENT_MISMATCH")
    progress = upload.get("progress")
    verification = upload.get("verification")
    if document.checklist_stage == "PRE_CONTRACT":
        expected = ITEMS.get(document.item_id)
    else:
        expected = "LEASE_CONTRACT" if document.checklist_stage == "CONTRACT" and document.item_id == "2" else None
    if not (
        document.can_analyze() and expected
        and isinstance(progress, dict) and progress.get("documentTypeCode") == expected
        and progress.get("stage") == document.checklist_stage and progress.get("itemId") == document.item_id
        and progress.get("detailedAnalysisAllowed") is True
        and progress.get("ocrStatus") == progress.get("classificationStatus") == "COMPLETED"
        and isinstance(verification, dict) and verification.get("confirmed") is True
    ):
        raise LeaseConversionError("LEASE_NOT_CONFIRMED")
    if expected != "LEASE_CONTRACT":
        try:
            return group_observations(expected, upload.get("observations", []), as_of)
        except ValueError:
            raise LeaseConversionError("INVALID_OBSERVATIONS") from None
    fields = upload.get("fields")
    if not isinstance(fields, dict):
        raise LeaseConversionError("INVALID_LEASE_FIELDS")
    try:
        lease = LeaseFields.model_validate({k: fields[k] for k in LeaseFields.model_fields if k in fields})
    except ValidationError:
        raise LeaseConversionError("INVALID_LEASE_FIELDS") from None
    raw = fields.get("specialClauses")
    groups = _clauses(raw)
    # 원문을 추론 응답에 복사하지 않는다. Spring이 확정본에서 코드 포인트 범위를 인용한다.
    cursor, spans = 0, []
    for group in groups:
        positions = []
        for sentence in group:
            start = raw.index(sentence, cursor)
            cursor = start + len(sentence)
            positions.append((start, cursor))
        spans.append(tuple(positions))
    return LeaseConversion(as_of, lease, groups, tuple(spans))


def convert_lease(upload: dict, *, document: "Document", as_of: date) -> LeaseConversion:
    converted = convert_document(upload, document=document, as_of=as_of)
    if not isinstance(converted, LeaseConversion):
        raise LeaseConversionError("LEASE_NOT_CONFIRMED")
    return converted
