from app.graph.workflow import graph, build_graph


def test_one_house_needs_input():
    out = graph.invoke({"action": "house_compare", "payload": {"house_ids": ["A"]}})

    assert out["status"] == "needs_input"
    assert "result" not in out


def test_two_houses_ok_with_explicit_test_agent():
    test_graph = build_graph({"house_compare": lambda state: {"status": "ok", "result": {"agent": "house_compare", "source": "mock"}}})
    out = test_graph.invoke({"action": "house_compare", "payload": {"house_ids": ["A", "B"]}})

    assert out["status"] == "ok"
    assert out["result"]["agent"] == "house_compare"


def test_deployed_graph_does_not_return_mock_success():
    out = graph.invoke({"action": "house_compare", "payload": {"house_ids": ["A", "B"]}})
    assert out["status"] == "error"
    assert out["error_code"] == "AGENT_UNAVAILABLE"
