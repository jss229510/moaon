"""백엔드 판독 결과를 참조해 허용된 서류의 상세 분석을 요청한다."""
from app.orchestration.agents import AgentRegistry
from app.orchestration.errors import CoordinationError
from app.orchestration.models import Agent, AgentCall, AgentReply, Property

from .models import Document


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
