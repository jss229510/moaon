# 기존 그래프에 입력 검증과 에이전트 노드를 연결한다.
from langgraph.graph import END, START, StateGraph

from app.agents.supervisor import supervisor
from app.graph.state import MaruState


def unavailable(state: MaruState):
    # 실제 에이전트가 없을 때 가짜 성공 대신 연결되지 않았음을 반환한다.
    return {"status": "error", "result": {}, "error_code": "AGENT_UNAVAILABLE"}


def build_graph(test_agents=None):
    """기존 요청 형식을 유지하는 검증·분기 그래프를 만든다."""
    builder = StateGraph(MaruState)
    builder.add_node("supervisor", supervisor)
    for name in ("neighborhood", "house_compare", "ocr_review"):
        builder.add_node(name, (test_agents or {}).get(name, unavailable))
        builder.add_edge(name, END)
    builder.add_edge(START, "supervisor")
    # supervisor의 검증 결과에 따라 에이전트 또는 종료로 이동한다.
    builder.add_conditional_edges("supervisor", lambda state: state["next_agent"], {
        "neighborhood": "neighborhood", "house_compare": "house_compare",
        "ocr_review": "ocr_review", "stop": END,
    })
    return builder.compile()


graph = build_graph()
