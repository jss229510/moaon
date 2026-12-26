# 기존 그래프 요청의 종류와 입력을 검사하여 다음 노드를 결정한다.
from pydantic import ValidationError

from app.graph.state import MaruState
from app.schemas.contracts import PAYLOAD_MODELS

def supervisor(state:MaruState):
    # 요청 종류에 맞는 입력 검증 모델을 선택한다.
    action = state["action"]

    model = PAYLOAD_MODELS.get(action)
    # 등록되지 않은 요청 종류는 예상하지 못한 에이전트로 보내지 않고 종료한다.
    if model is None:
        return {"status": "error", "result": {}, "error_code": "UNSUPPORTED_ACTION", "next_agent": "stop"}

    try:
        data = model.model_validate(state["payload"])
    except ValidationError as e:
        # 누락되거나 잘못된 필드를 모아 사용자 입력을 기다린다.
        missing = [str(err["loc"][0]) for err in e.errors()]
        return {
            "status" : "needs_input",
            "missing_fields" : missing,
            "next_agent" : "stop",
        }

    # 검증된 입력과 다음 에이전트 이름을 그래프에 전달한다.
    return {"payload" : data.model_dump(), "next_agent" : action}
