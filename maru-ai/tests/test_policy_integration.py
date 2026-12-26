"""Policy registration checks with synthetic agents and no external I/O."""
import asyncio
from uuid import uuid4

import pytest

from app.orchestration.agents import AgentRegistry
from app.orchestration.errors import CoordinationError
from app.orchestration.models import Agent, AgentCall, AgentReply, Conditions, Intent, Property
from app.orchestration.policy_integration import register_policy_agent
from app.orchestration.property_integration import PropertyRegistry, property_registry


def make_call():
    # 실제 계정 없이 요청 ID와 가상 매물을 만들어 에이전트 입력을 재현한다.
    return AgentCall(request_id=uuid4(), conversation_id=uuid4(), condition_version=2,
                     agent=Agent.POLICY, intent=Intent.POLICY, conditions=Conditions(),
                     property=Property(id="home-1", title="가상 매물", region="부산"))


def answer(call, **changes):
    # 요청 문맥을 그대로 되돌려주고, 개별 테스트는 필요한 필드만 바꾼다.
    return dict(request_id=str(call.request_id), conversation_id=str(call.conversation_id),
                condition_version=call.condition_version, agent="policy", property_id=call.property.id,
                status="ok", source_kind="mock", data={"policies": []}) | changes


async def client(call):
    return answer(call)


def test_registration_preserves_property_guard_and_original_registry():
    # 정책 등록 후에도 1단계 지역 검증이 살아 있고 원본 등록부는 변하지 않아야 한다.
    original = property_registry(client, version="property-v1", testing=True,
                                 region_validator=lambda requested, actual: requested == actual)
    combined = register_policy_agent(original, client, version=" policy-v1 ")
    assert isinstance(combined, PropertyRegistry)
    assert combined.region_validator is original.region_validator
    assert combined.adapters[Agent.PROPERTY] is original.adapters[Agent.PROPERTY]
    assert Agent.POLICY not in original.adapters
    assert combined.version(Agent.POLICY) == "policy-v1"
    assert asyncio.run(combined.execute(make_call())).status == "ok"


@pytest.mark.parametrize("bad_client,version,retry_safe", [
    (None, "v1", False), (lambda call: {}, "v1", False),
    (client, " ", False), (client, "x" * 129, False), (client, "v1", "yes"),
])
def test_invalid_registration_has_no_side_effect(bad_client, version, retry_safe):
    # 잘못된 설정을 거부할 때 원래 등록부가 반쯤 변경되지 않아야 한다.
    original = AgentRegistry(testing=True)
    with pytest.raises(ValueError):
        register_policy_agent(original, bad_client, version=version, retry_safe=retry_safe)
    assert not original.adapters


def test_duplicate_registration_rejected():
    # 두 번째 등록이 기존 정책 호출기를 모르게 교체하는 상황을 막는다.
    registered = register_policy_agent(AgentRegistry(testing=True), client, version="v1")
    with pytest.raises(ValueError):
        register_policy_agent(registered, client, version="v2")


@pytest.mark.parametrize("changes,code", [
    ({"property_id": "another-home"}, "AGENT_CONTEXT_MISMATCH"),
    ({"condition_version": 3}, "AGENT_CONTEXT_MISMATCH"),
    ({"data": {"policies": [{"id": "p", "title": "지원", "eligibility": "eligible"}]}}, "AGENT_SCHEMA_INVALID"),
    ({"status": "needs_input", "data": {"policies": []}}, "AGENT_FAILURE_WITH_DATA"),
])
def test_existing_response_guards_apply(changes, code):
    # 선택 매물·조건 버전·정책 근거·실패 응답에 대한 기존 검증을 확인한다.
    async def fake(call):
        return answer(call, **changes)

    registry = register_policy_agent(AgentRegistry(testing=True), fake, version="v1")
    with pytest.raises(CoordinationError, match=code):
        asyncio.run(registry.execute(make_call()))


def test_mock_response_cannot_be_used_in_production():
    # 운영 등록부에서는 테스트용 응답을 성공 결과로 표시하지 않는다.
    registry = register_policy_agent(AgentRegistry(), client, version="v1")
    with pytest.raises(CoordinationError, match="MOCK_RESULT_REJECTED"):
        asyncio.run(registry.execute(make_call()))


@pytest.mark.parametrize("as_model", [False, True])
def test_policy_source_must_be_explicit_even_with_model_default(as_model):
    # 딕셔너리와 모델 객체 모두 출처 누락을 거부해야 기본값 real로 위장되지 않는다.
    async def missing_source(call):
        data = answer(call)
        del data["source_kind"]
        return AgentReply.model_validate(data) if as_model else data

    registry = register_policy_agent(AgentRegistry(testing=True), missing_source, version="v1")
    with pytest.raises(CoordinationError, match="AGENT_SCHEMA_INVALID"):
        asyncio.run(registry.execute(make_call()))


def test_duplicate_policy_ids_are_rejected():
    # 같은 ID가 두 번 오면 향후 정책 선택과 금액 계산에 혼동이 생긴다.
    policy = {"id": "same", "title": "가상 정책", "eligibility": "needs_check"}

    async def duplicate(call):
        return answer(call, data={"policies": [policy, policy]})

    registry = register_policy_agent(AgentRegistry(testing=True), duplicate, version="v1")
    with pytest.raises(CoordinationError, match="AGENT_SCHEMA_INVALID"):
        asyncio.run(registry.execute(make_call()))
