"""19-2. 실제 서비스에 접속하지 않고 두 신청 경로와 인용 위치를 검증한다."""
import json
import sys

import httpx
import pytest

from policy_agent import newlywed_answer as cli
from policy_agent import pdf_index, policy_answer
from policy_agent.applicant_groups import newlywed as n

PAN = "2015122300021142"
BODY = """3-3. 신혼부부·한부모가족 계층
입주자모집공고일 현재, 무주택세대구성원
➀-㉮ (신혼부부) 혼인중인 자
➀-㉯ (예비신혼부부) 혼인을 계획 중이며 입주 전까지 혼인사실을 증명할 수 있을 것
➀-㉰ (한부모가족) 한부모 전용 문장
② 혼인기간이 7년 이내일 것 또는 6세 이하 자녀(태아포함)를 둔 자
③ 해당세대의 월평균소득이 기준 이하(맞벌이 부부 기준 이하)일 것
※ 맞벌이 2인 가구의 경우 별도 기준 이하일 것
④ 해당 세대의 총 자산가액 합산기준과 자동차가액이 기준 이하 일 것
⑤ 본인 또는 배우자 중 1인이 주택청약종합저축 가입사실을 증명할 수 있을 것
⑥ 혼인으로 구성될 세대의 세대구성원 모두 무주택자일 것"""
DOCS = """신
혼
부
부
계
층
신혼부부 · 공급신청자의 혼인관계증명서 (※ 반드시 상세증명서로 발급)
예비
신혼부부
· 행복주택 예비신혼부부 신청 확인서(공사양식)
· 행복주택 예비신혼부부 세대구성 확인서
· 대표신청자가 아닌 신청자(예비배우자)의 신분증 사본 제출"""


def chunk(text=BODY, page=1, section=n.BODY, start=0, name="sample.pdf"):
    return dict(pan_id=PAN, page=page, file_name=name, section=section,
                start=start, end=start + len(text), quote=text)


def quotes(result):
    return "\n".join(s["quote"] for s in result["sources"])


@pytest.mark.parametrize("group", list(n.GROUPS))
def test_routes_and_doc_rows(group):
    result = n.combine(PAN, group, [], [chunk(), chunk(DOCS, 3, n.EXTRA)])
    text = quotes(result)
    assert "한부모 전용" not in text
    assert "맞벌이 2인" in text and "자동차가액" in text and "청약종합저축" in text
    if group == "newlywed":
        assert "혼인기간" in text and "또는 6세" in text and "상세증명서" in text
        assert "예비배우자" not in text and "혼인사실" not in text
    else:
        assert "입주 전까지 혼인사실" in text and "모두 무주택자" in text
        assert "신분증 사본" in text and "신청 확인서" in text and "세대구성 확인서" in text
        assert "혼인기간" not in text and "공급신청자의 혼인관계증명서" not in text


@pytest.mark.parametrize("body", [
    "신혼부부에게도 해당하는 일반 안내",
    BODY.split("➀-㉯")[0],
    BODY.replace("3-3. 신혼부부·한부모가족 계층", "3-2. 청년 계층"),
])
def test_no_route_no_evidence(body):
    common = chunk("주민등록표등본 (상세, 전부표기)", 2, n.COMMON)
    result = n.combine(PAN, "engaged", [], [chunk(body), common, chunk(DOCS, 3, n.EXTRA)])
    assert not result["route_found"] and not result["sources"]


def test_other_section_cannot_supply_missing_income_or_notes():
    body = BODY.split("③")[0] + "\n3-4. 고령자\n③" + BODY.split("③")[1]
    next_page = chunk("맞벌이부부 여부 판단기준 소득이 있는 여부를 판단함", 2)
    text = quotes(n.combine(PAN, "newlywed", [], [chunk(body), next_page]))
    assert "혼인기간" in text and "맞벌이" not in text


def test_overlaps_and_file_isolation():
    rows = [chunk(BODY[:145]), chunk(BODY[110:], start=110), chunk(DOCS, 3, n.EXTRA, name="other.pdf")]
    text = quotes(n.combine(PAN, "engaged", [], rows))
    assert text.count("혼인사실") == 1 and "신분증 사본" not in text
    with pytest.raises(ValueError):
        n.combine(PAN, "newlywed", [], [{**chunk(), "pan_id": "999"}])
    with pytest.raises(ValueError):
        n.combine(PAN, "newlywed", [], [chunk(), chunk("불일치", start=2)])


def test_not_indexed_and_unconfirmed_skip_generation(monkeypatch):
    monkeypatch.setattr(policy_answer, "ask_qwen", lambda *_: pytest.fail("근거 없는 모델 호출"))
    monkeypatch.setattr(pdf_index, "count", lambda *_: 0)
    result = cli.sample_profile(1)
    bundle = cli.attach(result, "engaged", client=object())
    assert cli.answer(bundle)["answers"][0]["retrieval"] == "not_indexed"
    monkeypatch.setattr(pdf_index, "count", lambda *_: 2)
    monkeypatch.setattr(n, "retrieve", lambda *_: n.combine(PAN, "engaged", [], []))
    item = cli.answer(cli.attach(result, "engaged", client=object()))["answers"][0]
    assert item["generation"] == "skipped" and item["retrieval"] == "unconfirmed"
    assert item["eligibility"] == "needs_check"


def test_hybrid_search_and_model_handoff(monkeypatch):
    seen = set()

    def serve(request):
        if request.url.path.endswith("/_mapping"):
            return httpx.Response(200, json={pdf_index.INDEX: pdf_index.SCHEMA})
        body = json.loads(request.content)
        assert '"pan_id": "' + PAN + '"' in json.dumps(body)
        if request.url.path.endswith("/_count"):
            return httpx.Response(200, json={"_shards": {"failed": 0}, "count": 2})
        assert request.url.path.endswith("/_search")
        pdf = request.url.path == f"/{pdf_index.INDEX}/_search"
        seen.add((pdf, "knn" in body))
        scope = body["knn"]["filter"] if "knn" in body else body["query"]
        hits = []
        if pdf:
            for row in [chunk(), chunk(DOCS, 3, n.EXTRA)]:
                if {"term": {"section": row["section"]}} in scope["bool"]["filter"]:
                    hits.append({"_id": pdf_index.doc_id(row), "_source": row})
        elif "eligibility" in json.dumps(scope):
            row = dict(pan_id=PAN, page=1, file_name="sample.pdf", type="eligibility", quote="입주 전까지 혼인사실을 증명할 수 있을 것")
            hits.append({"_id": "item", "_score": 1, "_source": row})
        return httpx.Response(200, json={"timed_out": False, "_shards": {"failed": 0}, "hits": {"hits": hits}})

    monkeypatch.setattr(n.pdf_retriever, "vectors", lambda texts: [[0.1] * 1024 for _ in texts])
    with httpx.Client(base_url="https://example.invalid", transport=httpx.MockTransport(serve)) as client:
        bundle = cli.attach(cli.sample_profile(1), "engaged", sample=True, client=client)
    assert len(seen) == 4
    assert next(iter(bundle["lh_evidence"].values()))["result"]["both"] == 1

    def draft(sources, **_):
        assert "혼인사실" in sources[0]["quote"]
        return policy_answer.Draft(tips=[policy_answer.Tip(source_id=1, sentence="혼인 증명 시점을 확인해 보세요.")])

    monkeypatch.setattr(policy_answer, "ask_qwen", draft)
    item = cli.answer(bundle)["answers"][0]
    assert item["retrieval"] == "partial" and item["tips"][0]["page"] == 1


@pytest.mark.parametrize(("group", "count"), [("newlywed", 19), ("engaged", 24)])
def test_local_cli_if_sample_files_exist(group, count, monkeypatch, capsys):
    root = pdf_index.BATCH.parent / "processed" / "lh"
    path = root / f"{PAN}_text.json"
    if not path.is_file() or not (root / "2015122300021185_text.json").is_file():
        pytest.skip("로컬 공고 두 건이 필요합니다.")
    monkeypatch.setattr(httpx.Client, "send", lambda *_a, **_kw: pytest.fail("로컬 모드 외부 호출"))
    monkeypatch.setattr(sys, "argv", ["newlywed_answer", "--sample", "--" + group,
                                      "--check-local", "--limit", "2", "--json"])
    cli.main()
    seoul, wonju = json.loads(capsys.readouterr().out)["answers"]
    assert seoul["pan_id"] == PAN and seoul["confirmed"] == seoul["planned"] == count
    assert seoul["generation"] == "skipped" and seoul["eligibility"] == "needs_check"
    pages = json.loads(path.read_text(encoding="utf-8-sig"))["pages"]
    for source in seoul["sources"]:
        page = pages[source["page"] - 1]["text"]
        assert page[source["start"]:source["end"]] == source["quote"]
    assert "동의서" in quotes(seoul) and "주거약자" not in quotes(seoul)
    assert ("혼인기간" in quotes(seoul)) == (group == "newlywed")
    assert ("예비배우자)의 신분증" in quotes(seoul)) == (group == "engaged")
    assert wonju["retrieval"] == "unconfirmed" and not wonju["sources"]
