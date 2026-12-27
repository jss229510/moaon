"""실제 Spring 자료와 직접 입력한 매물로 정책 에이전트만 실행한다."""

import argparse
import asyncio
import os
from uuid import uuid4

from pydantic import ValidationError

from app.orchestration.agents import AgentRegistry
from app.orchestration.errors import CoordinationError
from app.orchestration.models import Agent, AgentCall, Conditions, Intent, Property

from .service import policy_adapter


def main():
    parser = argparse.ArgumentParser(description="선택한 집의 주거정책 후보 조회")
    parser.add_argument("--region", required=True, help="시도부터 입력한 매물 소재지")
    parser.add_argument("--lease-type", choices=["MONTHLY", "JEONSE"])
    parser.add_argument("--deposit-won", type=int, help="실제 보증금(원)")
    parser.add_argument("--monthly-rent-won", type=int, help="실제 월세(원)")
    parser.add_argument("--age", type=int, help="만 나이")
    parser.add_argument("--homeless", choices=["yes", "no"], help="무주택 여부")
    parser.add_argument("--source", choices=["youth", "lh"], help="특정 제공처만 조회")
    parser.add_argument("--spring-origin", default=os.getenv("MARU_SPRING_ORIGIN", "http://127.0.0.1:8080"))
    args = parser.parse_args()
    try:
        call = AgentCall(
            request_id=uuid4(), conversation_id=uuid4(), condition_version=1,
            agent=Agent.POLICY, intent=Intent.POLICY,
            conditions=Conditions(age_years=args.age, homeless=args.homeless, lease_type=args.lease_type),
            property=Property(id="local", title="직접 입력한 매물", region=args.region,
                              deposit_won=args.deposit_won, monthly_rent_won=args.monthly_rent_won),
        )
        agents = AgentRegistry({Agent.POLICY: policy_adapter(args.spring_origin, source=args.source)})
        reply = asyncio.run(agents.execute(call))
    except (ValidationError, ValueError):
        parser.error("매물 지역, 나이, 원 단위 금액과 Spring 주소를 확인하세요.")
    except CoordinationError as error:
        parser.error(f"{error.code} · Spring 정책 자료 API와 응답 형식을 확인하세요.")
    print(reply.model_dump_json(indent=2))


if __name__ == "__main__":
    main()
