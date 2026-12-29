"""공개 PDF와 로컬 가짜 응답으로 검사한다. 외부 다운로드와 실제 색인 쓰기는 없다."""
import io
import json
from pathlib import Path
import sys
import tempfile

import httpx
import pytest

from policy_agent import lh_pdf_batch as batch


@pytest.fixture
def base(monkeypatch):
    with tempfile.TemporaryDirectory(dir=Path.cwd()) as tmp:
        path = Path(tmp)
        monkeypatch.setattr(batch, "DATA", path)
        yield path


def attachment(number="1", multiple=False):
    return batch.Attachment("001", number, f"https://apply.lh.or.kr/lhapply/lhFile.do?fileid={number}",
                            f"notice-{number}.pdf", multiple)


def text_doc(file, text="공고문"):
    return {"pan_id": file.pan, "file_name": file.name, "lh_file_id": file.file_id,
            "page_count": 1, "pages": [{"page": 1, "text": text}]}


def test_plan_offline(monkeypatch):
    monkeypatch.setattr(batch, "catalog", lambda: {"001": ("영구임대", [attachment()])})
    monkeypatch.setattr(sys, "argv", ["lh_pdf_batch"])
    monkeypatch.setattr(httpx.Client, "send", lambda *_a, **_kw: pytest.fail("unexpected network"))
    monkeypatch.setattr(batch, "create_client", lambda *_: pytest.fail("unexpected ES"))
    batch.main()


@pytest.mark.parametrize("action", ["--prepare", "--write", "--verify"])
def test_requires_scope(monkeypatch, action):
    monkeypatch.setattr(sys, "argv", ["lh_pdf_batch", action])
    with pytest.raises(SystemExit) as result:
        batch.main()
    assert result.value.code == 2


def test_no_redirect_or_non_pdf():
    def reply(req):
        return httpx.Response(302, headers={"location": "https://example.invalid/file"})
    with httpx.Client(transport=httpx.MockTransport(reply)) as client:
        with pytest.raises(httpx.HTTPStatusError):
            batch.download(client, attachment())
    with httpx.Client(transport=httpx.MockTransport(lambda req: httpx.Response(200, content=b"html"))) as client:
        with pytest.raises(ValueError):
            batch.download(client, attachment())


def test_cache_resume_and_changed_file_id(base):
    f = attachment()
    batch.save_new(f.text_path, text_doc(f))
    batch.prepare(f, None)
    with pytest.raises(FileExistsError):
        batch.save_new(f.text_path, text_doc(f, "수정"))
    assert batch.read_json(f.text_path) == text_doc(f)
    with pytest.raises(ValueError, match="첨부 번호"):
        batch.load_docs("001", [attachment("2")])


def test_existing_alias_retains_original_id(base, monkeypatch):
    monkeypatch.setattr(batch.pdf_index, "BATCH", base / "lh_batch")
    f = attachment()
    data = text_doc(f)
    del data["lh_file_id"]
    data["file_name"] = f"{f.pan}.pdf"
    batch.save_new(f.text_path, data)
    assert batch.load_docs(f.pan, [f]) == batch.pdf_index.load_chunks(f.pan)


def test_multi_attachment_is_one_write_or_none(base, monkeypatch):
    files = [attachment(i, True) for i in ("1", "2")]
    notices = {"001": ("행복주택", files)}
    calls = []
    def index(client, pan, docs, *, write=False):
        calls.append((pan, {r["file_name"] for r in docs.values()}, write))
    monkeypatch.setattr(batch.pdf_index, "index_notice", index)
    batch.save_new(files[0].text_path, text_doc(files[0]))
    assert batch.run(notices, elastic=object(), write=True)["미준비"] == 1
    assert not calls
    batch.save_new(files[1].text_path, text_doc(files[1]))
    batch.run(notices, elastic=object(), write=True)
    batch.run(notices, elastic=object())
    assert calls == [("001", {f.name for f in files}, flag) for flag in (True, False)]


def test_blank_or_wrong_pan_never_indexed(base, monkeypatch):
    f = attachment()
    batch.save_new(f.text_path, text_doc(f, "  "))
    monkeypatch.setattr(batch.pdf_index, "index_notice", lambda *_a, **_kw: pytest.fail("unexpected write"))
    assert batch.run({f.pan: ("영구임대", [f])}, elastic=object(), write=True)["확인 필요"] == 1
    with pytest.raises(ValueError):
        batch.load_docs("002", [f])


def test_catalog_duplicate_names_are_disambiguated(base, monkeypatch):
    # 실제 프로젝트의 첨부 선별 함수를 사용하되 테스트 자료만 읽는다.
    root = str(batch.pdf_index.BATCH.parent.parents[1])
    monkeypatch.syspath_prepend(root)
    records = [{"notice": {"PAN_ID": "001", "AIS_TP_CD_NM": "공공임대"},
                "detail": [{"dsAhflInfo": [{"CMN_AHFL_NM": "공고문.pdf", "AHFL_URL": attachment(i).url}
                                            for i in ("1", "2")]}]}]
    path = base / "raw/lh/notice_details.json"
    path.parent.mkdir(parents=True)
    path.write_text(json.dumps(records), encoding="utf-8")
    files = batch.catalog()["001"][1]
    assert len({f.name for f in files}) == len({f.text_path for f in files}) == 2
    records[0]["detail"][0]["dsAhflInfo"][0]["AHFL_URL"] = "https://example.invalid/a.pdf"
    path.write_text(json.dumps(records), encoding="utf-8")
    with pytest.raises(ValueError):
        batch.catalog()


def test_local_sample_if_available():
    pytest.importorskip("pypdf")
    pan = "2015122300021142"
    path = batch.DATA / "raw/lh/pdfs" / f"{pan}.pdf"
    if not path.exists():
        pytest.skip("서울공릉 연습 PDF 없음")
    file = batch.Attachment(pan, "1", "", path.name, False)
    data = batch.extract(file, io.BytesIO(path.read_bytes()))
    assert data["page_count"] == 40
    rows = list(batch.pdf_index.chunks(pan, data))
    assert len(rows) > 40
    for row in rows:
        text = data["pages"][row["page"] - 1]["text"]
        assert row["quote"] == text[row["start"]:row["end"]]
