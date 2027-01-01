"""확정된 Spring 서류에서 같은 추론 API를 거쳐 비동기 결과까지 검증한다."""
import asyncio
import json
from datetime import date
from unittest.mock import Mock

import httpx
import pytest
from fastapi.testclient import TestClient

from ocr_agent.api_server import create_app
from ocr_agent.converter import convert_document, LeaseConversionError
from ocr_agent.inference import LeaseInferenceClient
from ocr_agent.jobs import LeaseJobs
from ocr_agent.lease_prompt import PROMPTS, RULES
from ocr_agent.models import Document
from ocr_agent.property_input import REGISTER, BUILDING
from ocr_agent.risk_analyzer import LEASE_PATH, REQUEST, parse_finding
from ocr_agent.service import analyze_confirmed_document

DAY = date(2027, 1, 1)
TOKEN = "a" * 64


def upload(doc, *words):
    return {"fileId": "private.pdf", "contentType": "application/pdf", "size": 655,
            "progress": {"stage": "PRE_CONTRACT", "itemId": "registry" if doc == REGISTER else "building",
                         "ocrStatus": "COMPLETED", "classificationStatus": "COMPLETED",
                         "documentTypeCode": doc, "detailedAnalysisAllowed": True},
            "verification": {"confirmed": True}, "fields": {"ignored": "private-name"},
            "observations": [{"page": 2, "line": n, "text": word} for n, word in enumerate(words, 1)]}


def convert(data):
    return convert_document(data, document=Document.from_spring(data), as_of=DAY)


def output(doc, rule, **changes):
    source = RULES[doc][rule]["reference_pool"][0]
    finding = dict(rule_id=rule, subject_ref="E1", level="UNKNOWN", evidence_refs=["E1"],
                   reference_ids=[source], missing_facts=[2])
    return json.dumps({"findings": [{**finding, **changes}]})


@pytest.mark.parametrize("doc,word,rule", [
    (REGISTER, "채권최고액금368,000,000원", "REGISTRY_001"), (REGISTER, "압류", "REGISTRY_002"),
    (REGISTER, "가압류", "REGISTRY_003"), (REGISTER, "임의경매개시결정", "REGISTRY_004"),
    (REGISTER, "신탁등기", "REGISTRY_005"), (REGISTER, "말소등기", "REGISTRY_006"),
    (BUILDING, "위반건축물", "BUILDING_001"), (BUILDING, "제1종근린생활시설", "BUILDING_002"),
    (BUILDING, "시정완료", "BUILDING_004"),
])
def test_confirmed_upload_through_shared_endpoint_and_jobs(doc, word, rule):
    data = upload(doc, word)
    item = Document.from_spring(data)
    predict = Mock(return_value=output(doc, rule))
    app = create_app(token=TOKEN, predict=predict)

    async def run():
        async with app.router.lifespan_context(app):
            client = LeaseInferenceClient("http://127.0.0.1:19123", TOKEN, transport=httpx.ASGITransport(app=app))
            jobs = LeaseJobs(client)
            ticket = jobs.submit(owner="owner", document=item, upload=data, as_of=DAY)
            async with asyncio.timeout(4):
                while (reply := jobs.get(ticket.job_id, owner="owner", document=item)).status == "PROCESSING":
                    await asyncio.sleep(0.001)
            await jobs.aclose()
            assert reply.status == "COMPLETED"
            assert word in reply.result.summary and "추가 확인" in reply.result.summary
            assert "주의 신호 0건" not in reply.result.summary
            assert "2쪽 1줄" in reply.result.checks[0]
            assert RULES[doc][rule]["facts_to_check"][1] in reply.result.checks[0]

    asyncio.run(run())
    messages = predict.call_args.args[0]
    assert messages[0]["content"] == PROMPTS[doc] and "private" not in str(messages)
    payload = json.loads(messages[1]["content"])
    assert payload["lease"] is None and payload["document_type"] == doc
    assert payload["evidence"] == [{"type": "mention", "text": word, "page": 2, "line": 1, "ref": "E1"}]


def test_distinct_rights_and_cancellation_are_not_joined_or_summed():
    result = convert(upload(REGISTER, "근저당권설정", "채권최고액금100,000,000원",
                            "채권최고액금100,000,000원", "등기말소")).model_inputs()
    assert [len(item["evidence"]) for item in result] == [3, 1]
    assert all("targetRank" not in str(item) and "maximumWon" not in str(item) for item in result)


def test_designation_and_correction_are_not_assumed_to_be_the_same_case():
    data = upload(BUILDING, "위반건축물지정", "무단증축", "시정완료", "위반건축물표시해제")
    data["observations"][1]["line"] = 1
    data["observations"][3]["line"] = 3
    groups = [REQUEST.validate_python(d) for d in convert(data).model_inputs()]
    assert [[o.text for o in g.evidence] for g in groups] == [
        ["위반건축물지정", "무단증축"], ["시정완료", "위반건축물표시해제"]]
    assert groups[0].supplemental_facts != groups[1].supplemental_facts


@pytest.mark.parametrize("invalid", [
    {"text": "주소 테스트"}, {"text": "채권최고액금01012345678원"}, {"text": "위반건축물"},
    {"page": True}, {"page": 11}, {"line": 0}, {"owner": "private-name"},
])
def test_both_boundaries_reject_invalid_observations(invalid):
    data = upload(REGISTER, "압류")
    payload = convert(data).model_inputs()[0]
    data["observations"][0].update(invalid)
    with pytest.raises(LeaseConversionError):
        convert(data)
    payload["evidence"][0].update(invalid)
    with pytest.raises(ValueError):
        REQUEST.validate_python(payload)


def test_reject_unverified_wrong_stage_and_untrusted_context():
    data = upload(BUILDING, "아파트")
    payload = convert(data).model_inputs()[0]
    doc = Document.from_spring(data)
    data["verification"]["confirmed"] = False
    with pytest.raises(LeaseConversionError):
        convert(data)
    data["verification"]["confirmed"] = True
    data["progress"]["itemId"] = "registry"
    with pytest.raises(LeaseConversionError):
        convert_document(data, document=doc, as_of=DAY)
    predict = Mock()
    with TestClient(create_app(token=TOKEN, predict=predict)) as api:
        for change in [{"supplemental_facts": "private-name"}, {"stage": "CONTRACT"},
                       {"document_type": REGISTER}, {"lease": {}}, {"fileId": "secret"}]:
            res = api.post(LEASE_PATH, json={**payload, **change}, headers={"Authorization": "Bearer " + TOKEN})
            assert res.status_code == 422 and "private" not in res.text
    predict.assert_not_called()


def test_wrong_rule_or_missing_evidence_fails_closed():
    req = REQUEST.validate_python(convert(upload(REGISTER, "압류")).model_inputs()[0])
    for bad in [output(BUILDING, "BUILDING_001"), output(REGISTER, "REGISTRY_003"),
                output(REGISTER, "REGISTRY_002", evidence_refs=["E1", "E2"])]:
        with pytest.raises(ValueError, match="INVALID_MODEL_OUTPUT"):
            parse_finding(bad, req)


def test_old_archive_or_headers_only_do_not_start_inference():
    client = Mock()
    for d in [upload(REGISTER), upload(BUILDING, "주용도", "건축면적"), upload(REGISTER, "가처분")]:
        if not d["observations"]:
            d.pop("observations")
        result = asyncio.run(analyze_confirmed_document(d, document=Document.from_spring(d), as_of=DAY, client=client))
        assert result.checks and not result.warnings
    client.analyze.assert_not_called()


def pair():
    data = upload(REGISTER, "근저당권설정", "설정등기말소")
    data["observations"][0]["detail"] = dict(section="B", rank=1, date="2024-01-03", maximumWon=130000000)
    data["observations"][1]["detail"] = dict(section="B", rank=3, date="2025-04-08", targetRank=1)
    return data


def test_linked_entries_require_consistent_reciprocal_ranks_at_both_boundaries():
    payload, = convert(pair()).model_inputs()
    assert REQUEST.validate_python(payload).topic() == "REGISTRY_006"
    first, second = payload["evidence"]
    assert first["maximumWon"] == 130000000 and first["cancellationCandidate"] == second["rank"]
    for change in [dict(rank=4), dict(section="A"), dict(targetRank=2), dict(date="2023-01-02"),
                   dict(date="2028-01-02"), dict(date="2026-02-29"), dict(owner="private")]:
        with pytest.raises(ValueError):
            REQUEST.validate_python({**payload, "evidence": [first, {**second, **change}]})


@pytest.mark.parametrize("reason", ["duplicate", "reversed", "orphan", "future"])
def test_unreliable_target_stays_unlinked(reason):
    data = pair()
    rows = data["observations"]
    if reason == "duplicate":
        rows.append({**rows[0], "line": 3})
    elif reason == "reversed":
        rows[0]["line"] = 5
    elif reason == "orphan":
        rows.pop(0)
    else:
        rows[1]["detail"]["date"] = "2028-01-01"
    payloads = convert(data).model_inputs()
    assert "cancellationCandidate" not in str(payloads) and "targetRank" not in str(payloads)
    for p in payloads:
        REQUEST.validate_python(p)


def test_structured_history_and_main_use_do_not_claim_unit_or_resolution():
    data = upload(BUILDING, "다중주택", "위반건축물지정", "위반건축물표시해제")
    for row, detail in zip(data["observations"], [
        dict(event="MAIN_USE"), dict(event="DESIGNATE", date="2024-01-02"),
        dict(event="RELEASE", date="2025-03-01")], strict=True):
        row["detail"] = detail
    purpose, history = [REQUEST.validate_python(p) for p in convert(data).model_inputs()]
    assert "주용도는 다중주택" in purpose.supplemental_facts and "미확인" in purpose.supplemental_facts
    assert [e.kind for e in history.evidence] == ["DESIGNATE", "RELEASE"]
    assert history.topic() == "BUILDING_004"
    data["observations"][0]["detail"] = dict(event="MARK")
    with pytest.raises(LeaseConversionError):
        convert(data)

