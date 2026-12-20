from langgraph.graph import END, START, StateGraph

from app.agents.supervisor import supervisor
from app.graph.state import MaruState


def unavailable(state: MaruState):
    return {"status": "error", "result": {}, "error_code": "AGENT_UNAVAILABLE"}


def build_graph(test_agents=None):
    """Legacy shape retained. The deployed graph never fabricates successful results."""
    builder = StateGraph(MaruState)
    builder.add_node("supervisor", supervisor)
    for name in ("neighborhood", "house_compare", "ocr_review"):
        builder.add_node(name, (test_agents or {}).get(name, unavailable))
        builder.add_edge(name, END)
    builder.add_edge(START, "supervisor")
    builder.add_conditional_edges("supervisor", lambda state: state["next_agent"], {
        "neighborhood": "neighborhood", "house_compare": "house_compare",
        "ocr_review": "ocr_review", "stop": END,
    })
    return builder.compile()


graph = build_graph()
