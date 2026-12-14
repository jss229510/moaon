from langgraph.graph import END, START, StateGraph

from app.agents.supervisor import supervisor
from app.graph.state import MaruState


# 가짜 주방: 팀원 코드가 오기 전까지 사용
def mock_agent(name):
    def run(state: MaruState):
        return {"status": "ok", "result": {"agent": name, "source": "mock"}}
    return run


builder = StateGraph(MaruState)
builder.add_node("supervisor", supervisor)

for name in ("neighborhood", "house_compare", "ocr_review"):
    builder.add_node(name, mock_agent(name))
    builder.add_edge(name, END)

builder.add_edge(START, "supervisor")
builder.add_conditional_edges(
    "supervisor",
    lambda state: state["next_agent"],
    {
        "neighborhood": "neighborhood",
        "house_compare": "house_compare",
        "ocr_review": "ocr_review",
        "stop": END,
    },
)

graph = builder.compile()