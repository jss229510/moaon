"""20단계. 외부 서비스와 실제 계정 없이 검증한다."""
import json
import sys

import httpx
import pytest
from pydantic import ValidationError

from policy_agent import policy_answer as pa
from policy_agent import profile_router as router


def keys(**facts):
    return [c["group"] for c in router.classify(router.Facts(**facts))]


@pytest.mark.parametrize(("age", "expected"), [
    (None, []), (18, []), (19, ["youth"]), (39, ["youth"]),
    (40, []), (64, []), (65, ["senior"]),
])
def test_age_hints(age, expected):
    assert keys(age=age) == expected


def test_multiple_paths_and_no_inferred_status():
    assert keys(age=25, student=True, career="artist") == ["student", "early-career", "youth"]
    assert keys(age=26, marriage="married") == ["newlywed"]
    assert keys(age=67, housing_benefit=True) == ["housing-benefit", "senior"]
    assert keys(age=40, single_parent=True) == ["single-parent"]
    assert keys(age=42, marriage="planned") == ["engaged"]
    assert "age" not in router.questions(router.Facts(age=26))
    assert "student" in router.questions(router.Facts(age=26))
    with pytest.raises(ValidationError):
        router.Facts(age=True)
    with pytest.raises(ValidationError):
        router.Facts(age=121)


def test_questions_preserve_unknown_and_profile(monkeypatch):
    answers = iter(["", "1", "3", "", "2"])
    monkeypatch.setattr("builtins.input", lambda: next(answers))
    before = router.Facts(age=25)
    after = router.ask(before)
    assert before.student is None and after.student is True
    assert after.marriage is None and after.single_parent is None
    assert after.housing_benefit is False and after.career == "artist"


def test_preview_no_search_and_no_private_data(monkeypatch):
    monkeypatch.setattr(router, "route", lambda *_a, **_kw: pytest.fail("검색 호출 금지"))
    result = router.newlywed_answer.sample_profile(1)
    data = router.run_plan(result, router.Facts(age=25), sample=True)
    assert data["mode"] == "plan" and data["lh_count"] == 1
    assert "answers" not in data["candidates"][0] and "birthDate" not in json.dumps(data)


def test_all_routes_with_real_local_text(monkeypatch):
    root = router.multi_query_retriever.BATCH
    pan = "2015122300021142"
    if not (root / "chunks" / f"{pan}_chunks.json").exists() or not (
            root.parent / "processed" / "lh" / f"{pan}_text.json").exists():
        pytest.skip("서울공릉 로컬 데이터 필요")
    monkeypatch.setattr(httpx.Client, "send", lambda *_a, **_kw: pytest.fail("로컬 모드 외부 호출"))
    result = router.newlywed_answer.sample_profile(1)
    seen = set()
    for facts in (router.Facts(age=26, student=True, career="artist", marriage="planned"),
                  router.Facts(single_parent=True, housing_benefit=True),
                  router.Facts(age=65, marriage="married")):
        data = router.run_plan(result, facts, sample=True, local=True)
        for c in data["candidates"]:
            seen.add(c["group"])
            item = c["answers"][0]
            assert item["pan_id"] == pan and item["retrieval"] == "matched"
            assert item["generation"] == "skipped" and item["eligibility"] == "needs_check"
            if c["group"] == "housing-benefit":
                assert len(item["exemptions"]) == 2
            if c["group"] == "early-career":
                assert "예술활동증명서" in "".join(s["quote"] for s in item["sources"])
    assert len(seen) == 8


def test_no_student_evidence_no_common_only_answer(monkeypatch):
    monkeypatch.setattr(router.multi_query_retriever, "check_local",
                        lambda _: ("x", [{"labels": ["공통 · 동의서"]}], []))
    data = router.run_plan(router.newlywed_answer.sample_profile(1), router.Facts(student=True), local=True)
    assert data["candidates"][0]["answers"][0]["retrieval"] == "unconfirmed"


@pytest.mark.parametrize(("mode", "status"), [("timeout", "unavailable"), ("empty", "filtered"), ("ok", "qwen")])
def test_compact_model_prompt_and_status(mode, status, monkeypatch):
    monkeypatch.setenv("MARU_POLICY_QWEN_TIMEOUT", "180")
    item = dict(id="lh-123-10-sample", title="샘플", evidence=[], checks=[])
    sources = [dict(id=i, type="eligibility" if i < 5 else "documents",
                    quote="무주택세대구성원" if i < 5 else "주민등록표등본",
                    matches=[{"label": "항목"}], page=i) for i in range(1, 9)]
    entry = dict(pan_id="123", status="matched", result=dict(pan_id="123", sources=sources, missing=[]))

    def respond(request):
        payload = json.loads(request.content)
        assert len(json.loads(payload["messages"][1]["content"])) == 4
        assert request.extensions["timeout"]["read"] == 180
        if mode == "timeout":
            raise httpx.ReadTimeout("timeout")
        tips = [] if mode == "empty" else [{"source_id": 1, "sentence": "무주택 여부를 확인해 보세요."}]
        return httpx.Response(200, json={"message": {"content": json.dumps({"tips": tips})}})

    answer = pa.explain(item, entry, transport=httpx.MockTransport(respond))
    assert answer["generation"] == status and len(answer["sources"]) == 8
    if mode == "timeout":
        assert answer["generation_error"] == "ReadTimeout"


@pytest.mark.parametrize("group", ["senior", "housing-benefit"])
def test_fixed_guide_only_uses_existing_refs(monkeypatch, group):
    mod = router.senior_benefit_answer
    label = mod.rules.plan(group)[0].label
    source = dict(id=4, type="eligibility", quote="무주택", page=12, matches=[{"label": label}])
    assert mod.evidence_checks(group, []) == []
    sample = router.newlywed_answer.sample_profile(1)
    result = dict(pan_id="2015122300021142", planned=2, missing=["추가 확인"], sources=[source])
    monkeypatch.setattr(mod, "lookup", lambda *_a, **_kw: dict(status="partial", result=result, exemptions=[]))
    def timed_out(*_a, **_kw):
        raise httpx.ReadTimeout("timeout")
    monkeypatch.setattr(pa, "ask_qwen", timed_out)
    item = mod.answer(mod.attach(sample, group, client=object()))["answers"][0]
    assert item["generation_error"] == "ReadTimeout" and not item["tips"]
    assert item["evidence_checks"][0]["source_id"] == 4
    assert len(item["evidence_checks"]) == 1 and item["sources"] == [source]


def test_saved_profile_does_not_expose_token_or_birth(monkeypatch, capsys):
    async def load(spring, token):
        assert token == "dummy-token"
        return router.profile_matcher.from_onboarding(router.profile_matcher.demo()[1])
    async def fetch(spring, conditions, regions, *, limit):
        assert conditions.age_years == 26 and regions
        return router.newlywed_answer.sample_profile(limit)
    monkeypatch.setattr(router, "getpass", lambda _: "dummy-token")
    monkeypatch.setattr(router.profile_matcher, "load_saved", load)
    monkeypatch.setattr(router.profile_matcher, "fetch_recommendations", fetch)
    monkeypatch.setattr(sys, "argv", ["profile_router", "--saved", "--json"])
    router.main()
    raw = capsys.readouterr().out
    assert "dummy-token" not in raw and "birthDate" not in raw
    assert json.loads(raw)["candidates"][0]["group"] == "youth"
