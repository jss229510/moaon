"""Spring 서류 메타데이터의 처리 범위와 분석 허용 조건."""
import asyncio
from unittest.mock import AsyncMock
from uuid import uuid4

import pytest

from ocr_agent.models import Document
from ocr_agent.service import analyze_document, document_inputs
from app.orchestration.errors import CoordinationError
from app.orchestration.models import Agent, AgentCall, Conditions, Intent, Property


def spring_file(**changes):
    return {
        "fileId": "lease",
        "contentType": "application/pdf",
        "size": 100,
        "originalName": "private.pdf",
        "fields": {"specialClauses": "private text"},
        "progress": {
            "stage": "CONTRACT", "itemId": "2", "ocrStatus": "COMPLETED",
            "classificationStatus": "COMPLETED", "detailedAnalysisAllowed": True,
            "documentTypeCode": "LEASE_CONTRACT", **changes,
        },
    }


@pytest.mark.parametrize("change", [
    {"stage": "POST_CONTRACT"}, {"stage": "CUSTOM_POLICY"}, {"itemId": None},
    {"ocrStatus": "FAILED"}, {"classificationStatus": "NEEDS_REVIEW"},
    {"documentTypeCode": "UNKNOWN"}, {"detailedAnalysisAllowed": False},
    {"stage": "PRE_CONTRACT", "itemId": "priorLeases", "documentTypeCode": "PRIOR_LEASE_RECORD"},
    {"itemId": "brokerReport", "documentTypeCode": "BROKER_DISCLOSURE_FORM"},
])
def test_ocr_only_does_not_forward_property_or_raw_fields(change):
    document = Document.from_spring(spring_file(**change))
    home = Property(id="home", title="테스트 주거지", region="부산")
    assert not document.can_analyze()
    assert document_inputs([document], "lease", home) == (document, None, [])
    assert "private" not in document.model_dump_json()


def test_approved_document_requires_a_selected_property():
    document = Document.from_spring(spring_file())
    assert document.can_analyze()
    assert document_inputs([document], "lease", None) == (document, None, ["selected_property"])


@pytest.mark.parametrize("source", ["SAMPLE", "RENTAL_TRANSACTION"])
def test_approved_document_rejects_unverified_property_source(source):
    document = Document.from_spring(spring_file())
    home = Property(id="home", title="예시 주거지", region="부산", source_kind=source)
    assert document_inputs([document], "lease", home) == (document, home, ["selected_property_verified"])
    ocr_only = Document.from_spring(spring_file(detailedAnalysisAllowed=False))
    assert document_inputs([ocr_only], "lease", home) == (ocr_only, None, [])


def test_document_outside_the_owned_list_is_rejected():
    with pytest.raises(CoordinationError) as caught:
        document_inputs([], "another-file", None)
    assert caught.value.code == "DOCUMENT_NOT_FOUND"


def test_analysis_uses_the_existing_ocr_reference_without_running_recognition():
    agents = AsyncMock()
    call = AgentCall(request_id=uuid4(), conversation_id=uuid4(), condition_version=1,
                     agent=Agent.DOCUMENT, intent=Intent.DOCUMENT, conditions=Conditions(),
                     document=Document.from_spring(spring_file()))
    with pytest.raises(CoordinationError) as caught:
        asyncio.run(analyze_document(agents, call))
    assert caught.value.code == "AGENT_SCHEMA_INVALID"
    agents.execute.assert_not_awaited()

    call.ocr_artifact_id = "confirmed-result"
    asyncio.run(analyze_document(agents, call))
    agents.execute.assert_awaited_once_with(call)
    assert call.agent == Agent.DOCUMENT
    assert call.ocr_artifact_id == "confirmed-result"
