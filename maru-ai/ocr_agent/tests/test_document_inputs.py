"""Spring 서류 메타데이터의 처리 범위와 분석 허용 조건."""
import pytest

from ocr_agent.models import Document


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
def test_ocr_only_does_not_allow_analysis_or_expose_raw_fields(change):
    document = Document.from_spring(spring_file(**change))
    assert not document.can_analyze()
    assert "private" not in document.model_dump_json()


@pytest.mark.parametrize("stage,item,code", [
    ("CONTRACT", "2", "LEASE_CONTRACT"),
    ("PRE_CONTRACT", "registry", "REAL_ESTATE_REGISTER"),
    ("PRE_CONTRACT", "building", "BUILDING_REGISTER"),
])
def test_only_matching_confirmed_document_is_eligible(stage, item, code):
    document = Document.from_spring(spring_file(stage=stage, itemId=item, documentTypeCode=code))
    assert document.can_analyze()
    assert "private" not in document.model_dump_json()
    mismatched = spring_file(stage=stage, itemId="0", documentTypeCode=code)
    assert not Document.from_spring(mismatched).can_analyze()
