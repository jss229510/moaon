# 등록된 하위 에이전트를 호출하고 응답 문맥·크기·형식을 검증한다.
import asyncio
import json
from dataclasses import dataclass
from typing import Awaitable, Callable

from pydantic import ValidationError

from .errors import CoordinationError
from .models import Agent, AgentCall, AgentReply, RESULT_MODELS


@dataclass(frozen=True)
class Adapter:
    # 실제 호출 함수와 테스트 전용 여부·재시도 가능 여부·버전을 함께 보관한다.
    call: Callable[[AgentCall], Awaitable[AgentReply]]
    test_only: bool = False
    retry_safe: bool = False
    version: str = "v1"


class AgentRegistry:
    def __init__(self, adapters: dict[Agent, Adapter] | None = None, *, testing=False):
        self.adapters = dict(adapters or {})
        self.testing = testing
        # 운영 등록부에 테스트 전용 에이전트가 섞이는 것을 막는다.
        if not testing and any(adapter.test_only for adapter in self.adapters.values()):
            raise ValueError("Test agents are not allowed outside tests")

    def version(self, agent):
        adapter = self.adapters.get(agent)
        return adapter.version if adapter else "unavailable"

    async def execute(self, call: AgentCall) -> AgentReply:
        # 문서 분석 요청은 분석 권한이 있는 문서가 있을 때만 진행한다.
        if call.agent == Agent.DOCUMENT and (not call.document or not call.document.can_analyze()):
            raise CoordinationError("DOCUMENT_NOT_FOUND", 404)
        # 등록된 어댑터만 호출하고 응답의 크기와 요청 문맥을 다시 검증한다.
        adapter = self.adapters.get(call.agent)
        # 등록되지 않은 하위 에이전트는 가짜 성공 대신 사용 불가로 처리한다.
        if adapter is None:
            raise CoordinationError("AGENT_UNAVAILABLE", 503)
        # 운영 매물 검색에는 지역 검증을 제공하는 등록부가 필요하다.
        if call.agent == Agent.PROPERTY and not self.testing:
            from .property_integration import PropertyRegistry
            # 운영 매물 응답은 지역 검증 전용 등록부에서만 처리한다.
            if not isinstance(self, PropertyRegistry):
                raise CoordinationError("PROPERTY_REGION_UNVERIFIED", 502)
        for attempt in range(2 if adapter.retry_safe else 1):
            try:
                async with asyncio.timeout(8):
                    raw = await adapter.call(call.model_copy(deep=True))
                # 정책 응답에서 출처가 빠지면 기본값 real로 오인할 수 있다.
                # 모델 객체도 생성 시 명시한 필드를 확인해 딕셔너리와 동일하게 검사한다.
                # 정책 응답은 출처 누락이 기본값 real로 바뀌지 않도록 명시 여부를 확인한다.
                if call.agent == Agent.POLICY:
                    fields = raw.model_fields_set if isinstance(raw, AgentReply) else raw.keys() if isinstance(raw, dict) else ()
                    # 출처 필드가 누락되면 실제 응답으로 간주하지 않고 형식 오류를 반환한다.
                    if "source_kind" not in fields:
                        raise CoordinationError("AGENT_SCHEMA_INVALID", 502)
                # 변경된 모델 객체도 딕셔너리로 변환한 뒤 다시 검증한다.
                payload = raw.model_dump(mode="json") if isinstance(raw, AgentReply) else raw
                # 큰 에이전트 응답이 저장소와 메모리를 과도하게 사용하지 못하게 제한한다.
                if len(json.dumps(payload, ensure_ascii=False).encode()) > 64 * 1024:
                    raise CoordinationError("AGENT_RESPONSE_TOO_LARGE", 502)
                reply = AgentReply.model_validate(payload)
                # 운영에서는 테스트 응답을 실제 결과로 표시하지 않는다.
                if reply.source_kind == "mock" and not self.testing:
                    raise CoordinationError("MOCK_RESULT_REJECTED", 502)
                # 응답이 같은 요청·대화·조건·자료에서 온 것인지 확인한다.
                if (reply.request_id, reply.conversation_id, reply.condition_version, reply.agent, reply.property_id, reply.document_id) != (
                    call.request_id, call.conversation_id, call.condition_version, call.agent,
                    call.property.id if call.property else None, call.document.id if call.document else None,
                ):
                    raise CoordinationError("AGENT_CONTEXT_MISMATCH", 502)
                # 성공 결과만 에이전트별 결과 모델로 다시 검증한다.
                if reply.status == "ok":
                    validated = RESULT_MODELS[call.agent].model_validate(reply.data)
                    reply.data = validated.model_dump(mode="json")
                    # 비교 결과가 사용자가 선택한 매물 집합과 정확히 일치해야 한다.
                    if call.agent == Agent.COMPARE:
                        expected = [home.id for home in call.properties]
                        returned = reply.data["property_ids"]
                        # 중복이 없고 요청한 매물 ID의 집합과 정확히 같을 때만 비교 결과를 허용한다.
                        if (len(returned) != len(expected) or len(set(expected)) != len(expected)
                                or set(returned) != set(expected)):
                            raise CoordinationError("AGENT_RESOURCE_MISMATCH", 502)
                # 실패·빈 결과·추가 입력 응답에 성공 데이터를 섞지 않도록 차단한다.
                elif reply.data:
                    raise CoordinationError("AGENT_FAILURE_WITH_DATA", 502)
                # 에이전트 오류를 빈 성공 응답으로 바꾸지 않는다.
                if reply.status == "error":
                    raise CoordinationError("AGENT_FAILED", 502)
                return reply
            except (TimeoutError, CoordinationError) as error:
                # 재시도해도 안전하다고 등록된 일시 오류만 한 번 더 호출한다.
                retry = isinstance(error, TimeoutError) or error.retryable
                # 재시도가 안전하다고 설정된 일시 오류만 한 번 더 호출한다.
                if retry and adapter.retry_safe and attempt == 0:
                    await asyncio.sleep(.05)
                    continue
                # 시간 초과는 에이전트 제한 시간 오류로 변환한다.
                if isinstance(error, TimeoutError):
                    raise CoordinationError("AGENT_TIMEOUT", 504, adapter.retry_safe) from None
                # 멱등성이 확인되지 않은 작업은 일시 오류라도 자동 재시도하지 않는다.
                if error.retryable and not adapter.retry_safe:
                    raise CoordinationError(error.code, error.status, False) from None
                raise
            except (ValidationError, ValueError, TypeError, KeyError):
                raise CoordinationError("AGENT_SCHEMA_INVALID", 502) from None
            except Exception:
                raise CoordinationError("AGENT_FAILED", 502) from None
        raise CoordinationError("RETRY_LIMIT", 502)
