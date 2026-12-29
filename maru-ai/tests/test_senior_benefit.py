"""19-4. 두 모집 절의 경계, 작성 제외 근거, 검색 및 모델 전달을 확인한다."""
import json
import sys

import httpx
import pytest

from policy_agent import newlywed_answer, pdf_index, policy_answer
from policy_agent import senior_benefit_answer as cli
from policy_agent.applicant_groups import senior_benefit as rules

PAN = "2015122300021142"
SENIOR = """3-4. 고령자
입주자모집공고일 현재, 무주택세대구성원으로서 아래의 요건을 모두 갖춘 65세 이상인 자
① 해당 세대의 월평균소득이 기준의 100퍼센트 이하
※ 단, 가구원수가 1인인 경우에는 120퍼센트, 2인인 경우에는 110퍼센트 이하일 것
② 해당 세대가 보유하고 있는 총 자산가액이 기준 이하이고 자동차가액이 기준 이하"""
BENEFIT = """3-5. 주거급여수급자
■ 공급대상자
입주자모집공고일 현재 무주택세대구성원인 주거급여수급자"""
COMMON = """개인정보수집·이용 및 제3자 제공 동의서 · 대상자 : 해당세대에 속하는 자 전원
* “주거급여수급자”로 신청하는 경우에는 ‘금융정보 등 제공 동의서’ 작성 제외
금융정보 등 (금융·신용·보험정보) 제공 동의서
자산 보유 사실확인서 · 증빙을 첨부하여 제출
* “주거급여수급자”로 신청하는 경우에는 작성 제외"""
CERT = """주거급여수급자
[해당자만 제출]
· 주거급여 수급자증명서 O 행정복지센터
· (필수 제출)주거급여 수급자증명서 O 행정복지센터
· 우선공급신청 시 확인할 서류
· 한부모가족 증명서"""


def chunk(text, section=rules.BODY, page=1, start=0, name="example.pdf"):
    return dict(pan_id=PAN, file_name=name, page=page, start=start, end=start + len(text),
                section=section, quote=text)


def quotes(rows):
    return "\n".join(s["quote"] for s in rows)


def test_two_sections_on_one_page():
    rows = [chunk(SENIOR + "\n" + BENEFIT), chunk(CERT, rules.EXTRA, 3)]
    senior = quotes(rules.combine(PAN, "senior", [], rows)["sources"])
    benefit = quotes(rules.combine(PAN, "housing-benefit", [], rows)["sources"])
    assert "65세" in senior and "120퍼센트" in senior and "110퍼센트" in senior
    assert "주거급여" not in senior and "65세" not in benefit and "자동차" not in benefit
    assert benefit.count("수급자증명서") == 1 and "한부모가족" not in benefit


@pytest.mark.parametrize("group", list(rules.GROUPS))
def test_mentions_or_common_alone_do_not_establish_route(group):
    rows = [chunk("■ 주거약자용 주택\n① 고령자(만 65세 이상인 자)\n주거급여수급자"),
            chunk(COMMON, rules.COMMON, 2), chunk(CERT, rules.EXTRA, 3)]
    result = rules.combine(PAN, group, [], rows)
    assert not result["route_found"] and not result["sources"]


def test_no_asset_exemption_without_its_own_note():
    rows = [chunk(BENEFIT), chunk(COMMON.rsplit("*", 1)[0], rules.COMMON, 2)]
    result = rules.combine(PAN, "housing-benefit", [], rows)
    assert "작성 제외 · 자산 보유 사실확인서" in result["missing"]
    assert "자산 보유" not in quotes(result["sources"])
    assert sum(s["exempt"] for s in result["sources"]) == 1


def test_only_same_file_and_consistent_overlap():
    rows = [chunk(BENEFIT[:35]), chunk(BENEFIT[20:], start=20),
            chunk(CERT, rules.EXTRA, 3, name="other.pdf")]
    result = rules.combine(PAN, "housing-benefit", [], rows)
    assert result["route_found"] and "수급자증명서" not in quotes(result["sources"])
    with pytest.raises(ValueError):
        rules.combine(PAN, "senior", [], [{**chunk(SENIOR), "pan_id": "999"}])
    with pytest.raises(ValueError):
        rules.combine(PAN, "senior", [], [chunk(SENIOR), chunk("오류", start=4)])


def test_next_section_cannot_supply_senior_requirements():
    rows = [chunk(SENIOR.split("①")[0] + "3-5. 주거급여수급자\n①" + SENIOR.split("①")[1])]
    found = rules.combine(PAN, "senior", [], rows)
    assert found["route_found"] and "자동차" not in quotes(found["sources"])


def test_not_indexed_and_unconfirmed_skip_qwen(monkeypatch):
    monkeypatch.setattr(policy_answer, "ask_qwen", lambda *_a, **_kw: pytest.fail("모델 호출 금지"))
    sample = newlywed_answer.sample_profile(1)
    monkeypatch.setattr(pdf_index, "count", lambda *_: 0)
    result = cli.answer(cli.attach(sample, "senior", client=object()))
    assert result["answers"][0]["retrieval"] == "not_indexed"
    monkeypatch.setattr(pdf_index, "count", lambda *_: 1)
    monkeypatch.setattr(rules, "retrieve", lambda *_: rules.combine(PAN, "senior", [], []))
    item = cli.answer(cli.attach(sample, "senior", client=object()))["answers"][0]
    assert item["retrieval"] == "unconfirmed" and item["generation"] == "skipped"


def test_search_and_model_separation(monkeypatch):
    seen = set()

    def serve(request):
        if request.url.path.endswith("/_mapping"):
            return httpx.Response(200, json={pdf_index.INDEX: pdf_index.SCHEMA})
        body = json.loads(request.content)
        assert '"pan_id": "' + PAN + '"' in json.dumps(body)
        if request.url.path.endswith("/_count"):
            return httpx.Response(200, json={"_shards": {"failed": 0}, "count": 3})
        assert request.url.path.endswith("/_search")
        pdf = request.url.path == f"/{pdf_index.INDEX}/_search"
        seen.add((pdf, "knn" in body))
        scope = body["knn"]["filter"] if "knn" in body else body["query"]
        hits = []
        if pdf:
            for row in [chunk(BENEFIT), chunk(COMMON, rules.COMMON, 2), chunk(CERT, rules.EXTRA, 3)]:
                if {"term": {"section": row["section"]}} in scope["bool"]["filter"]:
                    hits.append({"_id": pdf_index.doc_id(row), "_source": row})
        elif "eligibility" in json.dumps(scope):
            row = dict(pan_id=PAN, page=1, file_name="example.pdf", type="eligibility", quote="무주택세대구성원인 주거급여수급자")
            hits.append({"_id": "one", "_score": 1, "_source": row})
        return httpx.Response(200, json={"timed_out": False, "_shards": {"failed": 0}, "hits": {"hits": hits}})

    monkeypatch.setattr(rules.pdf_retriever, "vectors", lambda texts: [[0.1] * 1024 for _ in texts])
    with httpx.Client(base_url="https://example.invalid", transport=httpx.MockTransport(serve)) as client:
        bundle = cli.attach(newlywed_answer.sample_profile(1), "housing-benefit", sample=True, client=client)
    assert len(seen) == 4
    assert next(iter(bundle["lh_evidence"].values()))["result"]["both"] == 1

    def draft(sources, **_):
        assert "작성 제외" not in quotes(sources) and "금융정보" not in quotes(sources)
        return policy_answer.Draft(tips=[policy_answer.Tip(source_id=1, sentence="무주택 여부를 확인해 보세요.")])

    monkeypatch.setattr(policy_answer, "ask_qwen", draft)
    item = cli.answer(bundle)["answers"][0]
    assert item["retrieval"] == "partial" and item["tips"][0]["page"] == 1
    assert len(item["exemptions"]) == 2 and item["eligibility"] == "needs_check"


@pytest.mark.parametrize(("group", "total"), [("senior", 15), ("housing-benefit", 13)])
def test_local_cli_citations(group, total, monkeypatch, capsys):
    root = pdf_index.BATCH.parent / "processed" / "lh"
    path = root / f"{PAN}_text.json"
    if not path.is_file() or not (root / "2015122300021185_text.json").is_file():
        pytest.skip("로컬 공고 두 건이 필요합니다.")
    monkeypatch.setattr(httpx.Client, "send", lambda *_a, **_kw: pytest.fail("로컬 모드 외부 호출"))
    monkeypatch.setattr(sys, "argv", ["senior_benefit_answer", "--sample", "--" + group,
                                      "--check-local", "--limit", "2", "--json"])
    cli.main()
    data = json.loads(capsys.readouterr().out)
    seoul, wonju = data["answers"]
    assert seoul["pan_id"] == PAN and seoul["confirmed"] == seoul["planned"] == total
    assert seoul["generation"] == "skipped" and seoul["eligibility"] == "needs_check"
    pages = json.loads(path.read_text(encoding="utf-8-sig"))["pages"]
    for s in seoul["sources"] + seoul["exemptions"]:
        assert s["quote"] == pages[s["page"] - 1]["text"][s["start"]:s["end"]]
    assert wonju["retrieval"] == "unconfirmed" and not wonju["sources"]
    text = quotes(seoul["sources"])
    if group == "senior":
        assert "65세" in text and "자동차가액" in text and not seoul["exemptions"]
        assert "장애인" not in text and "수급자증명서" not in text
    else:
        assert len(seoul["exemptions"]) == 2 and text.count("수급자증명서") == 1
        assert "금융정보" not in text and "자산 보유" not in text and "고령자" not in text
        cli.display(data)
        shown = capsys.readouterr().out
        assert "작성 제외 · 금융정보" in shown and "작성 제외 · 자산 보유" in shown
