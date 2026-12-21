from app.graph.workflow import graph, build_graph


# 매물이 한 개뿐이면 비교를 실행하지 않고 추가 입력을 요청한다.
def test_one_house_needs_input():
    out = graph.invoke({"action": "house_compare", "payload": {"house_ids": ["A"]}})

    assert out["status"] == "needs_input"
    assert "result" not in out


# 명시적으로 주입한 테스트 에이전트로 두 매물 비교 흐름을 확인한다.
def test_two_houses_ok_with_explicit_test_agent():
    test_graph = build_graph({"house_compare": lambda state: {"status": "ok", "result": {"agent": "house_compare", "source": "mock"}}})
    out = test_graph.invoke({"action": "house_compare", "payload": {"house_ids": ["A", "B"]}})

    assert out["status"] == "ok"
    assert out["result"]["agent"] == "house_compare"


# 실제 에이전트가 없을 때 가짜 성공 대신 연결 불가를 반환한다.
def test_deployed_graph_does_not_return_mock_success():
    out = graph.invoke({"action": "house_compare", "payload": {"house_ids": ["A", "B"]}})
    assert out["status"] == "error"
    assert out["error_code"] == "AGENT_UNAVAILABLE"
