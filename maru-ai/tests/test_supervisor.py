from app.graph.workflow import graph


def test_one_house_needs_input():
    out = graph.invoke({"action": "house_compare", "payload": {"house_ids": ["A"]}})

    assert out["status"] == "needs_input"
    assert "result" not in out


def test_two_houses_ok():
    out = graph.invoke({"action": "house_compare", "payload": {"house_ids": ["A", "B"]}})

    assert out["status"] == "ok"
    assert out["result"]["agent"] == "house_compare"