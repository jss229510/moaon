"""19-1. 외부 서비스 없이 구간 경계, 신청 경로, 근거 전달을 확인한다."""
import json

import httpx
import pytest

from policy_agent import pdf_index, policy_evidence, youth_answer
from policy_agent.applicant_groups import youth as y


def chunk(text, page=1, start=0, section=y.BODY, pan="123", name="test.pdf"):
    return dict(pan_id=pan, page=page, start=start, end=start + len(text), quote=text,
                file_name=name, section=section)


BODY = """3-2. 청년 계층
■ 공급대상자
입주자모집공고일 현재, 무주택자로서 신청자 본인이 청년 또는 사회초년생인 경우 해당 조건을 모두 갖춘 자
➀-㉮ (청년) 19세 이상 39세 이하인 자
➀-㉯ (사회초년생) 다음 중 하나로 종사한 기간이 총 5년 이내인 자
1) 종사자 2) 구직급여 3) 예술인
② 혼인 중이 아닐 것
③ 해당 세대의 월평균소득 기준은 가구원 수별 기준 이하일 것
④ 해당세대의 총 자산가액과 자동차가액이 기준 이하
⑤ 본인 입주 전 주택청약종합저축 가입사실을 증명할 수 있을 것
"""
PROOF = "· 국민연금 가입증명서(전체이력) · 건강보험자격득실확인서(전체내역으로 발급)"
DOCS = ("청\n년\n계\n층\n사회초년생\n[소득이 있는 업무 종사자]" + PROOF
        + "[퇴직한 후 1년이 지나지 않은 자로 구직급여 수급자] 고용보험 수급자격증 또는 수급자격 인정명세서 " + PROOF
        + "[예술인] 예술활동증명서 " + PROOF)


def quotes(group, case=None, rows=None):
    if rows is None:
        rows = [chunk(BODY), chunk(DOCS, 2, section=y.EXTRA)]
    result = y.combine("123", y.plan(group, case), [], rows)
    return "\n".join(s["quote"] for s in result["sources"])


def test_separate_paths_and_no_borrowed_documents():
    youth = quotes("youth")
    career = quotes("early-career")
    assert "19세" in youth and "5년" not in youth and "국민연금" not in youth
    assert "5년" in career and "19세" not in career
    assert career.count("국민연금") == 3
    with pytest.raises(ValueError):
        y.plan("youth", "artist")


@pytest.mark.parametrize(("case", "expected"), [
    ("artist", "예술활동증명서"), ("jobseeker", "수급자격 인정명세서"), ("employed", "[소득이 있는 업무 종사자]"),
])
def test_only_selected_documents(case, expected):
    text = quotes("early-career", case)
    assert expected in text and text.count("국민연금") == 1
    assert "청약종합저축" in text


def test_no_mixing_sections():
    other = "3-3. 신혼부부 계층\n② 혼인 중이 아닐 것"
    body = BODY.split("②")[0] + other
    rows = [chunk(body), chunk(BODY, section="대학생 계층"), chunk(other, page=2)]
    assert "혼인" not in quotes("youth", rows=rows)
    assert not quotes("early-career", "artist", [chunk(DOCS.replace("예술활동증명서", ""), section=y.EXTRA)])


def test_join_only_verified_overlap():
    rows = [chunk(DOCS[:65], section=y.EXTRA), chunk(DOCS[40:], start=40, section=y.EXTRA)]
    assert "예술활동증명서" in quotes("early-career", "artist", rows)
    for key, value in (("page", 2), ("file_name", "new.pdf"), ("section", y.BODY)):
        assert not quotes("early-career", "artist", [rows[0], {**rows[1], key: value}])
    with pytest.raises(ValueError):
        y.spans("123", [rows[0], chunk("오류", start=40, section=y.EXTRA)])
    with pytest.raises(ValueError):
        y.spans("123", [chunk(BODY, pan="456")])


def test_search_filters_and_pdf_only(monkeypatch):
    def respond(request):
        if request.url.path.endswith("/_mapping"):
            return httpx.Response(200, json={pdf_index.INDEX: pdf_index.SCHEMA})
        body = json.loads(request.content)
        assert request.url.path.endswith("/_search")
        assert '"pan_id": "123"' in json.dumps(body)
        hits = []
        if request.url.path == f"/{pdf_index.INDEX}/_search":
            filters = (body["knn"]["filter"] if "knn" in body else body["query"])["bool"]["filter"]
            if {"term": {"section": y.BODY}} in filters:
                row = chunk(BODY)
                hits = [{"_id": pdf_index.doc_id(row), "_source": row}]
        return httpx.Response(200, json={"timed_out": False, "_shards": {"failed": 0}, "hits": {"hits": hits}})

    monkeypatch.setattr(y.pdf_retriever, "vectors", lambda texts: [[0.1] * 1024 for _ in texts])
    with httpx.Client(base_url="https://example.invalid", transport=httpx.MockTransport(respond)) as client:
        result = y.retrieve(client, "123", "youth")
    assert result["pdf_only"] == 6 and not result["both"]
    assert "청년 전용 서류" in result["missing"]


def test_missing_index_no_model(monkeypatch):
    monkeypatch.setattr(pdf_index, "count", lambda *_: 0)
    recommendations = policy_evidence.sample_profile(1)
    bundle = youth_answer.attach(recommendations, "youth", sample=True, client=object())
    item = youth_answer.answer(bundle)["answers"][0]
    assert item["retrieval"] == "not_indexed" and item["generation"] == "skipped"


@pytest.mark.parametrize("group", ["youth", "early-career"])
def test_two_sample_pdfs_if_present(group):
    root = pdf_index.BATCH.parent / "processed" / "lh"
    paths = [root / f"201512230002{suffix}_text.json" for suffix in ("1185", "1142")]
    if not all(p.is_file() for p in paths):
        pytest.skip("로컬 예제 공고가 없습니다.")
    bundle = youth_answer.attach(policy_evidence.sample_profile(2), group, sample=True, local=True)
    answers = youth_answer.answer(bundle)["answers"]
    assert len(answers) == 2
    for item in answers:
        pan = item["pan_id"]
        data = json.loads((root / f"{pan}_text.json").read_text(encoding="utf-8-sig"))
        partial = group == "youth" and pan.endswith("1185")
        assert item["retrieval"] == ("partial" if partial else "matched")
        assert item["missing"] == (["청년 전용 서류"] if partial else [])
        assert item["planned"] == (13 if group == "youth" else 17)
        assert item["generation"] == "skipped" and item["eligibility"] == "needs_check"
        for s in item["sources"]:
            page = data["pages"][s["page"] - 1]["text"]
            assert s["quote"] == page[s["start"]:s["end"]]
            assert "신청자 부모와 본인" not in s["quote"]
