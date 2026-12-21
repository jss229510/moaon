from pydantic import ValidationError

from app.graph.state import MaruState
from app.schemas.contracts import PAYLOAD_MODELS

def supervisor(state:MaruState):
    # 요청 종류에 맞는 입력 검증 모델을 선택한다.
    action = state["action"]

    model = PAYLOAD_MODELS.get(action)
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
