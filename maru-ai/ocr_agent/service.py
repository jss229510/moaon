"""백엔드 판독 결과를 참조해 허용된 서류의 상세 분석을 요청한다."""
from datetime import date

from app.orchestration.agents import AgentRegistry
from app.orchestration.errors import CoordinationError
from app.orchestration.models import Agent, AgentCall, AgentReply, Property

from .converter import LeaseConversion, convert_lease
from .inference import LeaseInferenceClient
from .lease_prompt import LEASE_RULES
from .models import Document, DocumentResult


async def analyze_confirmed_lease(
    upload: dict, *, document: Document, as_of: date, client: LeaseInferenceClient
) -> DocumentResult:
    """Spring에서 소유권 확인 후 조회한 계약서 한 건을 마루 응답으로 변환한다."""
    converted = convert_lease(upload, document=document, as_of=as_of)
    return await analyze_converted_lease(converted, client=client)


async def analyze_converted_lease(converted: LeaseConversion, *, client: LeaseInferenceClient) -> DocumentResult:
    """즉시 호출과 백그라운드 작업에서 동일한 결과 형식을 사용한다."""
    findings = await client.analyze(converted)
    if not findings:
        return DocumentResult(summary="분석할 특약이 없어요.", checks=["계약서의 특약란이 빠지지 않았는지 확인해 주세요."])

    warnings, checks = [], []
    for index, finding in enumerate(findings, 1):
        rule = LEASE_RULES[finding.rule_id]
        title = f"특약 묶음 {index} · {rule['topic']}"
        if finding.level == "UNKNOWN":
            missing = ", ".join(rule["facts_to_check"][i - 1] for i in finding.missing_facts)
            checks.append(f"{title} 판단 보류 — {missing} 확인 필요")
        elif finding.level in ("HIGH_RISK", "CAUTION"):
            level = "높은 위험" if finding.level == "HIGH_RISK" else "주의"
            warnings.append(f"{title} · {level}")
    return DocumentResult(
        summary=f"특약 {len(findings)}개 묶음에서 주의 또는 높은 위험 {len(warnings)}건, 판단 보류 {len(checks)}건을 찾았어요.",
        warnings=warnings, checks=checks,
    )


def document_inputs(documents: list[Document], document_id: str | None, selected: Property | None):
    """Spring이 소유권을 확인한 목록에서만 선택하고, OCR만 할 때는 매물 정보를 넘기지 않는다."""
    document = next((item for item in documents if item.id == document_id), None)
    if document_id and document is None:
        raise CoordinationError("DOCUMENT_NOT_FOUND", 404)
    if document and not document.can_analyze():
        return document, None, []
    missing = ["selected_property"] if selected is None else []
    if selected is not None and selected.source_kind in ("SAMPLE", "RENTAL_TRANSACTION"):
        missing.append("selected_property_verified")
    if document is None:
        missing.append("document_id")
    return document, selected, missing


async def analyze_document(agents: AgentRegistry, call: AgentCall) -> AgentReply:
    """분석 대상과 판독 결과 참조가 확인된 요청만 분석 어댑터에 넘긴다."""
    if call.agent != Agent.DOCUMENT or not call.document or not call.document.can_analyze():
        raise CoordinationError("DOCUMENT_NOT_FOUND", 404)
    if not call.ocr_artifact_id:
        raise CoordinationError("AGENT_SCHEMA_INVALID", 502)
    return await agents.execute(call)
