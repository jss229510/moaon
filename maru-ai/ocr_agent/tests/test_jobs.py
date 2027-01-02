"""모델 응답을 보류한 채 접수, 중복 요청, 순서, 사용자 격리, 종료 동작을 확인한다."""
import asyncio
from datetime import date
from unittest.mock import AsyncMock
from uuid import uuid4

import httpx
import pytest

from app.orchestration.errors import CoordinationError
from ocr_agent.api_server import create_app
from ocr_agent.converter import LeaseConversionError
from ocr_agent.inference import InferenceError, LeaseInferenceClient
from ocr_agent.jobs import LeaseJobs
from ocr_agent.models import Document


def request(owner="user-a", file_id="selected.pdf"):
    upload = {
        "fileId": file_id, "contentType": "application/pdf", "size": 800,
        "progress": {
            "stage": "CONTRACT", "itemId": "2", "documentTypeCode": "LEASE_CONTRACT",
            "classificationStatus": "COMPLETED", "ocrStatus": "COMPLETED", "detailedAnalysisAllowed": True,
        },
        "verification": {"confirmed": True},
        "fields": {"specialClauses": "노후 보일러 교체비는 임차인이 부담한다.", "ownerName": "private-name"},
    }
    return dict(owner=owner, document=Document.from_spring(upload), upload=upload, as_of=date(2026, 12, 29))


def read(jobs, ticket, req):
    return jobs.get(ticket.job_id, owner=req["owner"], document=req["document"])


async def finished(jobs, ticket, req):
    async with asyncio.timeout(3):
        while (reply := read(jobs, ticket, req)).status == "PROCESSING":
            await asyncio.sleep(0)
        return reply


def test_submit_returns_before_model_and_repeated_click_reuses_job():
    async def exercise():
        token = "a" * 40
        entered, release = asyncio.Event(), asyncio.Event()
        calls = []

        def predict(messages):
            calls.append(messages)
            return ('{"findings":[{"rule_id":"CONTRACT_001","subject_ref":"E1","level":"HIGH_RISK",'
                    '"evidence_refs":["E1"],"reference_ids":["L11"],"missing_facts":[]}]}')

        app = create_app(token=token, predict=predict)

        async def delayed(scope, receive, send):
            entered.set()
            await release.wait()
            await app(scope, receive, send)

        async with app.router.lifespan_context(app):
            client = LeaseInferenceClient("http://127.0.0.1:19123", token, transport=httpx.ASGITransport(app=delayed))
            jobs = LeaseJobs(client)
            req = request()
            ticket = jobs.submit(**req)
            assert ticket.status == "PROCESSING" and ticket.result is None
            await asyncio.wait_for(entered.wait(), 2)
            assert jobs.submit(**request()) == read(jobs, ticket, req) == ticket
            changed = request()
            changed["upload"]["fields"]["specialClauses"] = "수리비는 집주인이 부담한다."
            with pytest.raises(CoordinationError, match="USER_BUSY"):
                jobs.submit(**changed)
            req["upload"]["fields"].clear()
            release.set()
            done = await finished(jobs, ticket, req)
            assert done.status == "COMPLETED" and "높은 위험" in done.result.warnings[0]
            assert len(calls) == 1 and "보일러" in str(calls) and "private-name" not in str(calls)
            assert all(s not in done.model_dump_json() for s in ("보일러", "user-a", "selected.pdf", "private-name"))
            done.result.warnings.clear()
            assert read(jobs, ticket, req).result.warnings
            await jobs.aclose()

    asyncio.run(exercise())


def test_scoped_lease_job_uses_only_repair_evidence_and_keeps_request_identity():
    async def exercise():
        from ocr_agent.risk_analyzer import Finding
        client = AsyncMock()
        client.analyze.return_value = [Finding(rule_id="CONTRACT_001", subject_ref="E1", level="CAUTION",
                                               evidence_refs=["E1"], reference_ids=["L11"], missing_facts=[])]
        jobs = LeaseJobs(client)
        req = request()
        req["upload"]["fields"].update(depositWon=1000000,
                                      specialClauses="1. 보증금은 퇴거일에 반환한다.\n2. 수리비는 임차인이 부담한다.")
        uid = uuid4()
        ticket = jobs.submit(**req, request_id=uid, user_request="보증금 말고 수리 조항만 봐줘", excluded_topics=["보증금"])
        done = await finished(jobs, ticket, req)
        assert done.status == "COMPLETED" and "수선 의무" in done.result.warnings[0]
        item, = done.result.findings
        assert done.result.partial and item.suggestion
        assert req["upload"]["fields"]["specialClauses"][item.start:item.end] == "수리비는 임차인이 부담한다."
        payload, = client.analyze.await_args.args[0].model_inputs()
        assert "depositWon" not in payload["lease"]
        assert [e["text"] for e in payload["evidence"]] == ["수리비는 임차인이 부담한다."]
        with pytest.raises(CoordinationError, match="REQUEST_ID_REUSED"):
            jobs.submit(**req, request_id=uid)
        await jobs.aclose()
    asyncio.run(exercise())


def test_ownership_and_eligibility_checked_before_submit_and_read():
    async def exercise():
        client = AsyncMock()
        jobs = LeaseJobs(client)
        unconfirmed = request()
        unconfirmed["upload"]["verification"]["confirmed"] = False
        unsafe = request()
        unsafe["upload"]["fields"]["specialClauses"] = "연락처 010-0000-0000"
        for invalid in (unconfirmed, unsafe):
            with pytest.raises(LeaseConversionError):
                jobs.submit(**invalid)
        with pytest.raises(CoordinationError, match="USER_CONTEXT_REQUIRED"):
            jobs.submit(**request(owner=""))
        ticket = jobs.submit(**request())
        revoked = request()
        revoked["document"].detailed_analysis_allowed = False
        for invalid in (request(owner="user-b"), request(file_id="other.pdf"), revoked):
            with pytest.raises(CoordinationError, match="DOCUMENT_NOT_FOUND"):
                read(jobs, ticket, invalid)
        with pytest.raises(CoordinationError, match="DOCUMENT_NOT_FOUND"):
            jobs.get(uuid4(), owner="user-a", document=request()["document"])
        await jobs.aclose()
        client.analyze.assert_not_awaited()

    asyncio.run(exercise())


def test_single_gpu_serializes_users_and_failure_releases_next_job():
    async def exercise():
        entered, release = asyncio.Event(), asyncio.Event()
        client = AsyncMock()

        async def analyze(converted):
            if not entered.is_set():
                entered.set()
                await release.wait()
                raise InferenceError("private-error")
            from ocr_agent.risk_analyzer import Finding
            return [Finding(rule_id="CONTRACT_001", subject_ref="E1", level="NORMAL",
                            evidence_refs=["E1"], reference_ids=["L11"], missing_facts=[])]

        client.analyze.side_effect = analyze
        jobs = LeaseJobs(client)
        requests = [request(owner=f"user-{i}") for i in range(4)]
        tickets = [jobs.submit(**req) for req in requests]
        await asyncio.wait_for(entered.wait(), 2)
        assert client.analyze.await_count == 1
        with pytest.raises(CoordinationError, match="SERVER_BUSY"):
            jobs.submit(**request(owner="user-extra"))
        release.set()
        first = await finished(jobs, tickets[0], requests[0])
        assert first.status == "FAILED" and first.result is None and "private-error" not in first.message
        last = await finished(jobs, tickets[-1], requests[-1])
        assert last.status == "COMPLETED" and client.analyze.await_count == 4
        await jobs.aclose()

    asyncio.run(exercise())


def test_timeout_and_expiry():
    async def exercise():
        client = AsyncMock()

        async def never_finishes(converted):
            await asyncio.Event().wait()

        client.analyze.side_effect = never_finishes
        jobs = LeaseJobs(client, timeout=0.02, retention=0.05)
        req = request()
        ticket = jobs.submit(**req)
        failed = await finished(jobs, ticket, req)
        assert failed.status == "FAILED" and "시간이 초과" in failed.message and failed.result is None
        async with asyncio.timeout(2):
            with pytest.raises(CoordinationError, match="DOCUMENT_NOT_FOUND"):
                while read(jobs, ticket, req):
                    await asyncio.sleep(0.01)
        await jobs.aclose()

    asyncio.run(exercise())


def test_shutdown_cancels_current_and_waiting_jobs():
    async def exercise():
        entered, cancelled = asyncio.Event(), asyncio.Event()

        async def blocked(converted):
            entered.set()
            try:
                await asyncio.Event().wait()
            finally:
                cancelled.set()

        client = AsyncMock()
        client.analyze.side_effect = blocked
        jobs = LeaseJobs(client)
        ticket = jobs.submit(**request())
        jobs.submit(**request(owner="user-b"))
        await asyncio.wait_for(entered.wait(), 2)
        await jobs.aclose()
        assert cancelled.is_set() and client.analyze.await_count == 1
        with pytest.raises(CoordinationError, match="DOCUMENT_NOT_FOUND"):
            read(jobs, ticket, request())
        with pytest.raises(CoordinationError, match="AGENT_UNAVAILABLE"):
            jobs.submit(**request())

    asyncio.run(exercise())
