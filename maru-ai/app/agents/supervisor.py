from pydantic import ValidationError

from app.graph.state import MaruState
from app.schemas.contracts import PAYLOAD_MODELS

def supervisor(state:MaruState):
    # 1. 꺼낸다
    action = state["action"]

    # 2. action에 맞는 검사기 꺼내기
    model = PAYLOAD_MODELS.get(action)
    if model is None:
        return {"status": "error", "result": {}, "error_code": "UNSUPPORTED_ACTION", "next_agent": "stop"}

    try:
        data = model.model_validate(state["payload"])
    except ValidationError as e:
        # 3. 실패 : 빠지거나 잘못된 칸 이름을 모은다
        missing = [str(err["loc"][0]) for err in e.errors()]
        return {
            "status" : "needs_input",
            "missing_fields" : missing,
            "next_agent" : "stop",
        }

    # 4. 통과 : 정리된 값을 담고 갈 곳을 적는다.
    return {"payload" : data.model_dump(), "next_agent" : action}
