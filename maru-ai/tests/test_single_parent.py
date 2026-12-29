"""19-3. 검색 경계, 인용, 선택적 모델 호출을 외부 서비스 없이 검사한다."""
import json
import sys

import httpx
import pytest

from policy_agent import newlywed_answer, pdf_index, policy_answer
from policy_agent import single_parent_answer as cli
from policy_agent.applicant_groups import single_parent as sp

PAN = "2015122300021142"
BODY = """3-3. 신혼부부·한부모가족 계층
입주자모집공고일 현재, 무주택세대구성원
한부모가족은 ➀-㉰와 ③～⑤를 모두 갖춘 자
➀-㉮ (신혼부부) 혼인중인 자
➀-㉯ (예비신혼부부) 혼인을 계획 중이며 입주 전까지 혼인사실을 증명할 수 있을 것
➀-㉰ (한부모가족) 6세 이하 자녀를 둔 한부모인 자(태아포함)
② 혼인기간이 7년 이내일 것 또는 6세 이하 자녀를 둔 자
③ 해당세대의 월평균소득이 기준의 100퍼센트 이하(맞벌이 부부 120퍼센트 이하)일 것
※ 단, 가구원 수가 2인인 경우에는 110퍼센트, 맞벌이 2인 가구의 경우 130퍼센트 이하일 것
④ 해당 세대의 총 자산가액 합산기준과 자동차가액이 기준 이하 일 것
⑤ 본인 또는 배우자 중 1인이 주택청약종합저축 가입사실을 증명할 수 있을 것 (단, 한부모가족은 본인만 해당)
⑥ 혼인으로 구성될 세대의 세대구성원 모두 무주택자일 것"""


def chunk(text=BODY, *, start=0, page=1, section=sp.BODY, name="sample.pdf"):
    return dict(pan_id=PAN, file_name=name, page=page, section=section,
                quote=text, start=start, end=start + len(text))


def quotes(result):
    return "\n".join(s["quote"] for s in result["sources"])


def test_route_preserves_child_and_savings_exception():
    found = sp.combine(PAN, [], [chunk()])
    text = quotes(found)
    assert "태아포함" in text and "③～⑤" in text and "본인만 해당" in text
    assert "혼인기간" not in text and "⑥" not in text
    assert "100퍼센트" in text and "110퍼센트" in text
    assert "120퍼센트" not in text and "130퍼센트" not in text


def test_missing_savings_exception_and_next_section():
    body = BODY.split("(단,")[0] + "\n3-4. 고령자\n" + BODY.split("④")[1]
    found = sp.combine(PAN, [], [chunk(body)])
    assert "청약저축" not in quotes(found)
    assert "청약저축 · 한부모가족은 본인만 해당" in found["missing"]


@pytest.mark.parametrize("text", [
    "한부모가족은 재계약 조건 확인",
    BODY.replace("㉰ (한부모가족)", "㉰ (기타)"),
    BODY.replace("3-3. 신혼부부·한부모가족 계층", "3-2. 청년 계층"),
])
def test_no_route_skips_common_documents(text):
    docs = chunk("주민등록표등본 (상세, 전부표기)", page=2, section=sp.COMMON)
    found = sp.combine(PAN, [], [chunk(text), docs])
    assert not found["route_found"] and not found["sources"]


def test_offsets_and_isolation():
    rows = [chunk(BODY[:230]), chunk(BODY[140:], start=140),
            chunk("주민등록표등본 (상세, 전부표기)", name="other.pdf", section=sp.COMMON)]
    sources = sp.combine(PAN, [], rows)["sources"]
    assert sources and len({s["id"] for s in sources}) == len(sources)
    for s in sources:
        assert s["file_name"] == "sample.pdf" and s["quote"] == BODY[s["start"]:s["end"]]
    with pytest.raises(ValueError):
        sp.combine(PAN, [], [{**chunk(), "pan_id": "999"}])
    with pytest.raises(ValueError):
        sp.combine(PAN, [], [chunk(), chunk("불일치", start=2)])


def test_no_index_or_route_skips_generation(monkeypatch):
    monkeypatch.setattr(policy_answer, "ask_qwen", lambda *_a, **_kw: pytest.fail("호출 금지"))
    profile = newlywed_answer.sample_profile(1)
    monkeypatch.setattr(pdf_index, "count", lambda *_: 0)
    assert cli.answer(cli.attach(profile, client=object()))["answers"][0]["retrieval"] == "not_indexed"
    monkeypatch.setattr(pdf_index, "count", lambda *_: 1)
    monkeypatch.setattr(sp, "retrieve", lambda *_: sp.combine(PAN, [], []))
    item = cli.answer(cli.attach(profile, client=object()))["answers"][0]
    assert item["retrieval"] == "unconfirmed" and item["generation"] == "skipped"


def test_online_path_with_mock_search_and_model(monkeypatch):
    seen = set()

    def serve(request):
        if request.url.path.endswith("/_mapping"):
            return httpx.Response(200, json={pdf_index.INDEX: pdf_index.SCHEMA})
        body = json.loads(request.content)
        assert '"pan_id": "' + PAN + '"' in json.dumps(body)
        if request.url.path.endswith("/_count"):
            return httpx.Response(200, json={"_shards": {"failed": 0}, "count": 1})
        assert request.url.path.endswith("/_search")
        pdf = request.url.path == f"/{pdf_index.INDEX}/_search"
        seen.add((pdf, "knn" in body))
        scope = body["knn"]["filter"] if "knn" in body else body["query"]
        hits = []
        if pdf and {"term": {"section": sp.BODY}} in scope["bool"]["filter"]:
            hits.append({"_id": pdf_index.doc_id(chunk()), "_source": chunk()})
        elif not pdf and "eligibility" in json.dumps(scope):
            row = dict(pan_id=PAN, page=1, file_name="sample.pdf", type="eligibility", quote="6세 이하 자녀를 둔 한부모인 자")
            hits.append({"_id": "one", "_score": 1, "_source": row})
        return httpx.Response(200, json={"timed_out": False, "_shards": {"failed": 0}, "hits": {"hits": hits}})

    monkeypatch.setattr(sp.pdf_retriever, "vectors", lambda texts: [[0.1] * 1024 for _ in texts])
    with httpx.Client(base_url="https://example.invalid", transport=httpx.MockTransport(serve)) as client:
        bundle = cli.attach(newlywed_answer.sample_profile(1), sample=True, client=client)
    assert len(seen) == 4
    assert next(iter(bundle["lh_evidence"].values()))["result"]["both"] == 1

    def draft(sources, **_):
        ref = next(s["id"] for s in sources if "월평균소득" in s["quote"])
        return policy_answer.Draft(tips=[policy_answer.Tip(source_id=ref, sentence="맞벌이 소득 기준을 확인해 보세요.")])

    monkeypatch.setattr(policy_answer, "ask_qwen", draft)
    item = cli.answer(bundle)["answers"][0]
    assert item["retrieval"] == "partial" and not item["tips"]
    assert item["generation"] == "filtered" and item["eligibility"] == "needs_check"


def test_local_samples_and_citations(monkeypatch, capsys):
    root = pdf_index.BATCH.parent / "processed" / "lh"
    path = root / f"{PAN}_text.json"
    if not path.is_file() or not (root / "2015122300021185_text.json").is_file():
        pytest.skip("로컬 원문 두 건이 필요합니다.")
    monkeypatch.setattr(httpx.Client, "send", lambda *_a, **_kw: pytest.fail("로컬 모드 외부 호출"))
    monkeypatch.setattr(sys, "argv", ["single_parent_answer", "--sample", "--check-local", "--limit", "2", "--json"])
    cli.main()
    seoul, wonju = json.loads(capsys.readouterr().out)["answers"]
    assert seoul["pan_id"] == PAN and seoul["confirmed"] == seoul["planned"] == 20
    assert seoul["generation"] == "skipped"
    pages = json.loads(path.read_text(encoding="utf-8-sig"))["pages"]
    for s in seoul["sources"]:
        assert s["quote"] == pages[s["page"] - 1]["text"][s["start"]:s["end"]]
    text = quotes(seoul)
    assert "본인만 해당" in text and "동일주민등록등본" in text
    assert "임신진단서" in text and "입양관계증명서" in text
    assert "혼인관계증명서" not in text and "한부모가족 증명서" not in text
    assert wonju["retrieval"] == "unconfirmed" and not wonju["sources"]
