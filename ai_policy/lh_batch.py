"""Run from repository root with python -m ai_policy.lh_batch."""
import argparse
import hashlib
import io
import json
import re
import tempfile
from collections import Counter
from pathlib import Path
from urllib.parse import urlsplit

DATA = Path(__file__).resolve().parent / "data"
OUT = DATA / "lh_batch"
# Bump when extraction or validation changes. Older files lack item-level evidence.
CACHE_VERSION = 3
# 화면 분류만 바뀌면 PDF 요약을 다시 만들고 페이지별 AI 응답은 재사용한다.
DISPLAY_VERSION = 2


def attachments(record):
    files = {}
    for block in record["detail"]:
        for item in block.get("dsAhflInfo") or []:
            kind = item.get("SL_PAN_AHFL_DS_CD_NM") or ""
            name = item.get("CMN_AHFL_NM") or ""
            if "공고" not in kind and not re.search(r"공고문|모집공고|정정공고|공고\.pdf$", name, re.I):
                continue
            if "PDF" in kind.upper() or name.lower().endswith(".pdf"):
                files[item["AHFL_URL"]] = name or kind
    return files


def save(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    temp = tempfile.NamedTemporaryFile(dir=path.parent, delete=False)
    temp_path = Path(temp.name)
    try:
        with temp:
            temp.write(json.dumps(data, ensure_ascii=False, indent=2).encode("utf-8"))
        temp_path.replace(path)
    finally:
        temp_path.unlink(missing_ok=True)


def cached_extract(pages, directory, refresh):
    """Keep finished chunks if another page fails. Never reuse transport errors."""
    from ai_policy.preprocessing.extract_lh_requirements import (
        NoticeRequirements, OutputLimitError, extract_requirements, split_page,
    )

    content = json.dumps(pages, sort_keys=True).encode()
    digest = hashlib.sha256(content).hexdigest()
    path = directory / f"{pages[0]['page']}-{digest}.json"
    if path.exists() and not refresh:
        saved = json.loads(path.read_text(encoding="utf-8"))
        if saved.get("limit"):
            raise OutputLimitError("이전 응답 길이 초과")
        return NoticeRequirements.model_validate(saved)
    try:
        result = extract_requirements(pages)
    except OutputLimitError:
        if len(pages) > 1 or len(split_page(pages[0])) == 2:
            save(path, {"limit": True})
        raise
    save(path, result.model_dump())
    return result


def analyze_file(pan, url, refresh):
    import requests
    from pypdf import PdfReader
    from ai_policy.preprocessing.extract_lh_requirements import MODEL, analyze_notice

    parsed = urlsplit(url)
    if parsed.scheme != "https" or parsed.hostname != "apply.lh.or.kr":
        raise ValueError("LH 공식 HTTPS 첨부 주소를 확인하세요.")
    key = hashlib.sha256(f"{CACHE_VERSION}:{MODEL}:{url}".encode()).hexdigest()
    cache = OUT / "cache" / pan / f"{key}.json"
    if cache.exists() and not refresh:
        cached = json.loads(cache.read_text(encoding="utf-8"))
        if (cached.get("cache_version") == CACHE_VERSION
                and cached.get("display_version") == DISPLAY_VERSION
                and "replaced_items" in cached and "rejected_items" in cached
                and len(cached["rejected_items"]) == cached.get("rejected_count")
                and not cached.get("failed_chunks")):
            return cached

    response = requests.get(url, timeout=90, allow_redirects=False)
    response.raise_for_status()
    if not response.content.startswith(b"%PDF"):
        raise ValueError("PDF 응답이 아닙니다.")
    reader = PdfReader(io.BytesIO(response.content))
    pages = [{"page": n, "text": (page.extract_text() or "").strip()}
             for n, page in enumerate(reader.pages, 1)]
    readable = [page for page in pages if page["text"]]
    if not readable:
        raise ValueError("텍스트 없음 · OCR 필요")
    for page in readable:
        page["status"] = "EXTRACTED"
    result = analyze_notice(
        {"pan_id": pan, "pages": readable},
        extract_chunk=lambda chunk: cached_extract(chunk, cache.with_suffix(""), refresh),
    )
    if result["failed_chunks"]:
        raise RuntimeError(f"분석 실패 페이지 {result['failed_chunks']}")
    result["empty_pages"] = [p["page"] for p in pages if not p["text"]]
    result["cache_version"] = CACHE_VERSION
    result["display_version"] = DISPLAY_VERSION
    result["page_count"] = len(pages)
    save(cache, result)
    return result


def merge(pan, files, refresh):
    results = []
    errors = []
    for index, (url, name) in enumerate(files.items(), 1):
        print(f"  {index}/{len(files)} {name}", flush=True)
        try:
            results.append((name, analyze_file(pan, url, refresh)))
        except Exception as error:
            errors.append(f"{name}: {type(error).__name__} {error}")
    if errors:
        raise RuntimeError(" / ".join(errors))
    return combine_results(pan, results)


def combine_results(pan, results):
    """Attach the PDF identity before grouping documents across attachments."""
    from ai_policy.preprocessing.extract_lh_requirements import group_documents

    data = dict(pan_id=pan, files={}, eligibility=[], documents=[], review=[],
                rejected_items=[], replaced_items=[], analysis_files={}, status="EXTRACTED")
    for index, (name, result) in enumerate(results, 1):
        if result["pan_id"] != pan or result["failed_chunks"]:
            raise ValueError(f"{name}: 공고 번호 또는 분석 완료 여부를 확인하세요.")
        if len(result["rejected_items"]) != result["rejected_count"]:
            raise ValueError(f"{name}: 검증 제외 내역과 건수가 다릅니다.")
        key = str(index)
        data["files"][key] = name
        data["analysis_files"][key] = {
            "model": result["model"],
            "page_count": result["page_count"],
            "empty_pages": result["empty_pages"],
            "replaced_count": len(result["replaced_items"]),
            "rejected_count": result["rejected_count"],
        }
        for field in ("eligibility", "documents", "rejected_items", "replaced_items"):
            data[field].extend(dict(item, file_id=key) for item in result[field])
        if result["empty_pages"] or result["rejected_count"] or result["status"] == "NEEDS_REVIEW":
            data["review"].append(dict(file_id=key, empty_pages=result["empty_pages"],
                                       rejected_count=result["rejected_count"]))
    data["document_groups"] = group_documents(data["documents"])

    # 여러 PDF가 첨부된 공고는 어느 요약을 쓸지 검토가 필요함
    data["lhDisplay"] = (
        results[0][1].get("lhDisplay")
        if len(results) == 1
        else None
    )
    data["rejected_count"] = len(data["rejected_items"])
    data["rejection_reasons"] = dict(Counter(row["reason"] for row in data["rejected_items"]))
    if not (data["eligibility"] or data["documents"]):
        raise ValueError("근거가 확인된 항목이 없습니다.")
    if data["review"] or not data["eligibility"] or not data["documents"] or len(results) > 1:
        data["status"] = "NEEDS_REVIEW"
    return data


def store(data):
    from psycopg.types.json import Jsonb
    from ai_policy.loaders.load_policies import connect_db
    from ai_policy.loaders.load_lh_requirements import UPDATE_SQL

    with connect_db() as conn:
        cursor = conn.execute(UPDATE_SQL, (Jsonb(data), data["pan_id"]))
        if cursor.rowcount != 1:
            raise ValueError("DB에 해당 LH 공고가 없습니다. 먼저 정책을 동기화하세요.")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--list", action="store_true", help="첨부 현황만 출력")
    parser.add_argument("--write-db", action="store_true", help="DB에도 저장")
    parser.add_argument("--refresh", action="store_true", help="캐시 무시")
    parser.add_argument("--pan-id")
    args = parser.parse_args()
    records = json.loads((DATA / "raw/lh/notice_details.json").read_text(encoding="utf-8-sig"))
    jobs = {str(r["notice"]["PAN_ID"]): attachments(r) for r in records}
    if args.pan_id:
        if args.pan_id not in jobs:
            parser.error("해당 PAN_ID가 없습니다.")
        jobs = {args.pan_id: jobs[args.pan_id]}
    print(f"공고 {len(jobs)}건 / PDF {sum(map(len, jobs.values()))}개")
    if args.list:
        for pan, files in jobs.items():
            print(pan, len(files))
        return

    import requests
    from ai_policy.preprocessing.extract_lh_requirements import OLLAMA_URL, MODEL
    tags = requests.get(OLLAMA_URL.rsplit("/", 1)[0] + "/tags", timeout=10)
    tags.raise_for_status()
    if MODEL not in {m["name"] for m in tags.json()["models"]}:
        parser.error(f"Ollama 모델이 없습니다. ollama pull {MODEL}")

    report = {}
    for i, (pan, files) in enumerate(jobs.items(), 1):
        print(f"[{i}/{len(jobs)}] {pan}", flush=True)
        if not files:
            report[pan] = "NO_PDF"
            continue
        try:
            if not re.fullmatch(r"[0-9]+", pan):
                raise ValueError("잘못된 PAN_ID")
            data = merge(pan, files, args.refresh)
            save(OUT / f"{pan}_requirements.json", data)
            print(f"지원 조건 {len(data['eligibility'])}건, 서류 {len(data['documents'])}건 "
                  f"({len(data['document_groups'])}종), 원문 대체 {len(data['replaced_items'])}건, "
                  f"검증 제외 {data['rejected_count']}건 {data['rejection_reasons']}")
            if args.write_db:
                store(data)
            report[pan] = data["status"]
        except Exception as error:
            report[pan] = f"FAILED: {type(error).__name__} {error}"
        print(report[pan], flush=True)
    save(OUT / ("report.json" if not args.pan_id else f"{args.pan_id}_report.json"), report)
    if any(status.startswith("FAILED") for status in report.values()):
        raise SystemExit(1)


if __name__ == "__main__":
    main()
