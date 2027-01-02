"""총괄의 선택 매물과 조건으로 통합 검색을 실행하고 기존 Policy 계약을 유지한다."""

import asyncio
import time

from app.orchestration.errors import CoordinationError
from app.orchestration.models import Policy
from app.orchestration.schema import redact_identifiers
from . import profile_router, selected_home, unified_policy_search as search


# AgentRegistry의 8초 안에 Spring 자료 조회와 결과 검증까지 끝내야 한다.
REQUEST_SECONDS = 7.0
UNAVAILABLE = "추가 근거 조회가 지연되거나 연결되지 않아 자료실 기준으로 안내합니다. 원문을 확인하세요."


def prepare(rows, home, conditions, *, topic=None, topic_required=False, excluded_topics=()):
    try:
        candidates, _ = selected_home.filter_library(rows, [home.region])
    except (OSError, ValueError, KeyError, TypeError, AttributeError):
        # 지역 목록이 손상되면 시도 전체로 범위를 넓히지 않는다.
        raise CoordinationError("SERVICE_NOT_CONFIGURED", 503) from None
    user = conditions.model_copy(update={"region": home.region, "lease_type": home.lease_type})
    return search.recommend(candidates, user, [], home=home, topic=topic, topic_required=topic_required, excluded_topics=excluded_topics)


def notes(entry):
    """공식 자료의 날짜·URL은 기존 evidence에 두고 checks에는 짧은 근거만 넣는다."""
    if entry["retrieval"] == "error":
        yield UNAVAILABLE
        return
    reason = entry.get("rank_reason")
    if reason == "기재된 신청 기간 종료":
        yield reason
    if entry.get("general_source"):
        yield f"LH 공고 {entry['general_source']['page']}쪽에서 공통 신청자격을 확인하세요."
    for group in entry.get("answers", []):
        answer = group["answer"]
        if answer["retrieval"] not in ("matched", "partial"):
            continue
        for tip in answer.get("tips", []):
            yield f"{group['label']} · {tip['page']}쪽 · {tip['sentence']}"
        for source in answer.get("sources", []):
            labels = " · ".join(m["label"] for m in source["matches"])
            yield f"LH {source['page']}쪽 · {group['label']} · {labels} 확인"
    detail = entry.get("detail")
    if detail and entry["retrieval"] == "matched":
        # checks의 남은 공간이 작으면 안내문보다 정책 원문을 먼저 전달한다.
        for i in detail["selected"]:
            if type(i) is not int or not 1 <= i <= len(detail["evidence"]):
                continue
            line = detail["evidence"][i - 1]
            if line.get("id") == i and not line.get("detail_id"):
                yield "온통청년 원문 · " + line["quote"]
        if detail.get("guide"):
            yield "안내 초안 · " + detail["guide"]
    if reason and reason != "기재된 신청 기간 종료":
        yield reason


def policies(data, fallback=None):
    result = []
    for entry in data["items"]:
        policy = Policy.model_validate(entry["policy"])
        additions = [fallback] if fallback else notes(entry)
        for text in additions:
            if len(policy.checks) >= 10:
                break
            text = redact_identifiers(" ".join(text.split()))
            # 원문을 중간에서 잘라 금액이나 예외의 의미가 달라지지 않게 한다.
            if 0 < len(text) <= 128 and text not in policy.checks:
                policy.checks.append(text)
        result.append(policy)
    return result


class UnifiedSearch:
    def __init__(self, mode, password):
        self.mode = mode
        self.password = password
        self.pending = set()

    def retrieve(self, result, facts, lease, deadline):
        with search.create_client(self.password) as client:
            return search.unified(result, facts, client=client, qwen=self.mode == "qwen",
                                  lease_type=lease, rank=True, deadline=deadline)

    def finished(self, future):
        self.pending.discard(future)
        if not future.cancelled():
            future.exception()

    async def run(self, rows, home, conditions, started, *, topic=None, topic_required=False, excluded_topics=()):
        result = await asyncio.to_thread(prepare, rows, home, conditions, topic=topic, topic_required=topic_required, excluded_topics=excluded_topics)
        if result["status"] == "empty":
            return []
        facts = profile_router.Facts(age=conditions.age_years)
        base = search.unified(result, facts, lease_type=home.lease_type)
        if self.mode == "unified":
            return policies(base)
        deadline = started + REQUEST_SECONDS
        remaining = deadline - time.monotonic()
        if remaining <= 0 or not (self.password or "").strip() or len(self.pending) >= 2:
            return policies(base, UNAVAILABLE)
        # 요청이 종료되어도 동기 검색 스레드가 실제로 끝날 때까지 자리를 유지한다.
        future = asyncio.get_running_loop().run_in_executor(
            None, self.retrieve, result, facts, home.lease_type, deadline)
        self.pending.add(future)
        future.add_done_callback(self.finished)
        try:
            data = await asyncio.wait_for(asyncio.shield(future), remaining)
        except search.ERRORS:
            return policies(base, UNAVAILABLE)
        return policies(data)
