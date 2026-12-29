"""21단계. LH 첨부 원문을 준비하고 기존 lh_pdf_chunks_v1에 공고 단위로 색인한다.

python -m policy_agent.lh_pdf_batch
python -m policy_agent.lh_pdf_batch --pan-id 2015122300021159 --prepare
python -m policy_agent.lh_pdf_batch --pan-id 2015122300021159 --write
python -m policy_agent.lh_pdf_batch --all --housing-type 행복주택 --verify
"""
import argparse
from collections import Counter
from contextlib import nullcontext
from dataclasses import dataclass
from getpass import getpass
from importlib.util import find_spec
import io
import json
from pathlib import Path
import re
import sys
import tempfile
import time

import httpx

from policy_agent import pdf_index
from policy_agent.elastic_client import create_client

DATA = pdf_index.BATCH.parent
MAX_BYTES = 80 * 1024 * 1024
LINK = re.compile(r"https://apply\.lh\.or\.kr/lhapply/lhFile\.do\?fileid=([0-9]+)")


@dataclass(frozen=True)
class Attachment:
    pan: str
    file_id: str
    url: str
    name: str
    multiple: bool

    @property
    def text_path(self):
        base = DATA / "processed" / "lh"
        if self.multiple:
            return base / "attachments" / self.pan / f"{self.file_id}_text.json"
        return base / f"{self.pan}_text.json"


def read_json(path):
    return json.loads(path.read_text(encoding="utf-8-sig"))


def catalog():
    # 수집기와 같은 공고문 선별 규칙을 사용한다. LLM 분석 함수는 호출하지 않는다.
    root = str(DATA.parents[1])
    if root not in sys.path:
        sys.path.append(root)
    from ai_policy.lh_batch import attachments

    records = read_json(DATA / "raw" / "lh" / "notice_details.json")
    notices = {}
    for record in records:
        notice = record["notice"]
        pan = str(notice["PAN_ID"])
        pdf_index.check_pan(pan)
        if pan in notices:
            raise ValueError(f"{pan} 중복 공고 번호를 확인하세요.")
        urls = attachments(record)
        counts = Counter(urls.values())
        files = []
        for url, name in urls.items():
            match = LINK.fullmatch(url)
            if not match:
                raise ValueError(f"{pan} LH 공식 PDF 첨부 주소 형식을 확인하세요.")
            file_id = match[1]
            if counts[name] > 1:
                name = f"[{file_id}] {name}"
            files.append(Attachment(pan, file_id, url, name, len(urls) > 1))
        notices[pan] = (notice.get("AIS_TP_CD_NM") or "유형 미상", files)
    return notices


def download(client, file):
    if not LINK.fullmatch(file.url) or not file.url.endswith("=" + file.file_id):
        raise ValueError("허용되지 않은 첨부 주소")
    data = io.BytesIO()
    with client.stream("GET", file.url, follow_redirects=False) as response:
        response.raise_for_status()
        for block in response.iter_bytes(chunk_size=65536):
            if data.tell() + len(block) > MAX_BYTES:
                raise ValueError("PDF 크기가 80MiB를 초과합니다.")
            data.write(block)
    data.seek(0)
    if data.read(4) != b"%PDF":
        raise ValueError("PDF 응답이 아닙니다.")
    data.seek(0)
    return data


def extract(file, stream):
    from pypdf import PdfReader

    reader = PdfReader(stream)
    pages = []
    for i, page in enumerate(reader.pages, 1):
        text = (page.extract_text() or "").strip()
        pages.append({"page": i, "text": text, "status": "EXTRACTED" if text else "NEEDS_OCR"})
    if not pages:
        raise ValueError("페이지가 없는 PDF")
    return {"pan_id": file.pan, "file_name": file.name, "lh_file_id": file.file_id,
            "page_count": len(pages), "pages": pages}


def save_new(path, data):
    """같은 디렉터리에서 완성된 파일만 공개한다. 기존 원문은 교체하지 않는다."""
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as handle:
        temp = Path(handle.name)
    try:
        temp.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
        path.hardlink_to(temp)
    finally:
        temp.unlink(missing_ok=True)


def prepare(file, client):
    if file.text_path.exists():
        return
    # 예전 단일 PDF는 첨부 번호가 없으므로 새 파일을 받을 때 공식 URL로 다시 확인한다.
    with download(client, file) as stream:
        save_new(file.text_path, extract(file, stream))


def load_docs(pan, files):
    if not files:
        raise ValueError("공고문 PDF 없음")
    docs = {}
    for file in files:
        if file.pan != pan:
            raise ValueError("첨부 공고 번호 불일치")
        data = read_json(file.text_path)
        source_id = data.get("lh_file_id")
        if source_id != file.file_id:
            # 기존 서울공릉, 원주태장8처럼 첨부 번호가 없는 단일 파일은 기존 ID를 유지한다.
            if source_id is not None or file.multiple or data["file_name"] not in (file.name, f"{pan}.pdf"):
                raise ValueError("첨부 번호 또는 원문 파일명 불일치")
        elif data["file_name"] != file.name:
            raise ValueError("첨부 원문 이름 변경")
        blank = [p["page"] for p in data["pages"] if not (p["text"] or "").strip()]
        if blank:
            raise ValueError(f"첨부 {file.file_id} 빈 쪽 또는 OCR 확인 필요 {blank}")
        chunks = list(pdf_index.chunks(pan, data))
        if not chunks:
            raise ValueError("빈 원문")
        for row in chunks:
            key = pdf_index.doc_id(row)
            if key in docs:
                raise ValueError("중복된 원문 청크 ID")
            docs[key] = row
    return docs


def summary(notices):
    files = [f for _, fs in notices.values() for f in fs]
    existing = sum(f.text_path.is_file() for f in files)
    print(f"공고 {len(notices)}건 · PDF {len(files)}개 · 복수 첨부 {sum(len(fs)>1 for _, fs in notices.values())}건")
    print(f"로컬 원문 JSON {existing}개 · 미준비 {len(files) - existing}개")
    print(" / ".join(f"{k} {v}건" for k, v in Counter(t for t, _ in notices.values()).most_common()))


def run(notices, *, downloader=None, elastic=None, write=False, detailed=False):
    totals = Counter()
    for i, (pan, (kind, files)) in enumerate(notices.items(), 1):
        prefix = f"[{i}/{len(notices)}] {pan} · {kind}"
        try:
            if downloader is not None:
                for file in files:
                    if not file.text_path.exists():
                        print(prefix, "원문 준비", file.file_id, flush=True)
                        prepare(file, downloader)
                        time.sleep(0.5)
            if any(not f.text_path.is_file() for f in files):
                totals["미준비"] += 1
                if detailed or elastic is not None:
                    print(prefix, "미준비 · --prepare 필요")
                continue
            # 모든 첨부를 먼저 검증한 뒤 같은 공고의 청크를 한 묶음으로 넘긴다.
            docs = load_docs(pan, files)
            if elastic is not None:
                pdf_index.index_notice(elastic, pan, docs, write=write)
            status = "서버 검증 완료" if elastic is not None else "로컬 검증 완료"
            totals[status] += 1
            print(prefix, f"{len(docs)}개 청크 · {status}", flush=True)
        except httpx.HTTPStatusError as exc:
            totals["확인 필요"] += 1
            print(prefix, "HTTP", exc.response.status_code)
            if exc.response.status_code in (401, 403, 429):
                raise RuntimeError("인증 또는 요청 제한을 확인하세요. 일괄 작업을 중지했습니다.") from None
        except (httpx.RequestError, OSError, RuntimeError) as exc:
            if elastic is not None:
                raise RuntimeError(f"{pan} 서버 처리 중단 · {type(exc).__name__} · 확인 후 재실행하세요.") from exc
            totals["확인 필요"] += 1
            print(prefix, type(exc).__name__)
        except Exception as exc:
            # PDF마다 인코딩·손상 형태가 다르다. 한 건의 실패를 성공으로 기록하지 않는다.
            totals["확인 필요"] += 1
            detail = str(exc)[:170] if isinstance(exc, ValueError) else type(exc).__name__
            print(prefix, "확인 필요", detail, flush=True)
    print(" · ".join(f"{k} {n}건" for k, n in totals.items()))
    return totals


def main():
    parser = argparse.ArgumentParser(description="LH 원문 준비 · 기본 동작은 로컬 현황만 조회")
    scope = parser.add_mutually_exclusive_group()
    scope.add_argument("--pan-id")
    scope.add_argument("--all", action="store_true")
    parser.add_argument("--housing-type", help="예: 행복주택")
    parser.add_argument("--limit", type=int)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--prepare", action="store_true", help="없는 원문만 다운로드·텍스트 추출")
    mode.add_argument("--write", action="store_true", help="준비된 원문만 BGE-M3로 임베딩·색인")
    mode.add_argument("--verify", action="store_true", help="Elasticsearch 문서 수와 ID 대조")
    args = parser.parse_args()
    if (args.prepare or args.write or args.verify) and not (args.pan_id or args.all):
        parser.error("--pan-id 또는 --all로 작업 범위를 지정하세요.")
    if args.limit is not None and args.limit < 1:
        parser.error("--limit은 1 이상이어야 합니다.")
    try:
        notices = {pan: (kind, fs) for pan, (kind, fs) in catalog().items()
                   if (args.pan_id is None or pan == args.pan_id)
                   and (not args.housing_type or args.housing_type == kind)}
        if not notices:
            parser.error("일치하는 공고가 없습니다.")
        if args.limit:
            notices = dict(list(notices.items())[:args.limit])
        summary(notices)
        if args.prepare and find_spec("pypdf") is None:
            parser.error("pypdf가 필요합니다. 준비한 의존성 경로를 PYTHONPATH에 추가한 뒤 다시 시도하세요.")
        online = args.write or args.verify
        if online and not any(fs and all(f.text_path.is_file() for f in fs) for _, fs in notices.values()):
            parser.error("먼저 같은 범위에 --prepare를 실행하세요.")
        with (httpx.Client(timeout=90, trust_env=False) if args.prepare else nullcontext()) as downloader, \
                (create_client(getpass("Elasticsearch 비밀번호 입력: ")) if online else nullcontext()) as elastic:
            totals = run(notices, downloader=downloader, elastic=elastic, write=args.write, detailed=bool(args.pan_id))
        if totals["확인 필요"] or (online and totals["미준비"]):
            raise SystemExit(1)
    except ModuleNotFoundError as exc:
        parser.error(f"{exc.name} 패키지 또는 프로젝트 경로를 확인하세요.")
    except (OSError, ValueError, RuntimeError, KeyError, TypeError) as exc:
        parser.error(str(exc))


if __name__ == "__main__":
    main()
