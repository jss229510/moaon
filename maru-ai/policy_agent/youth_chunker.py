"""온통청년 주거 정책을 원문 필드별로 나눈다. 네트워크와 DB를 사용하지 않는다.

python -m policy_agent.youth_chunker
python -m policy_agent.youth_chunker --policy-id 20261224005400215063
python -m policy_agent.youth_chunker --save
python -m policy_agent.youth_chunker --verify
"""
import argparse
import hashlib
import json
import re
import tempfile
from collections import Counter
from pathlib import Path


YOUTH = Path(__file__).resolve().parents[2] / "ai_policy/data/processed/youth"
SOURCE = YOUTH / "housing_policies.json"
OUTPUT = YOUTH / "chunks/youth_chunks.json"
SIZE, OVERLAP = 700, 100

# 원문 필드, 검색 유형, 화면에 표시할 근거 이름
FIELDS = (
    ("plcyExplnCn", "overview", "정책 설명"),
    ("plcySprtCn", "benefit", "지원 내용"),
    ("addAplyQlfcCndCn", "eligibility", "추가 자격"),
    ("earnEtcCn", "eligibility", "소득 조건"),
    ("ptcpPrpTrgtCn", "eligibility", "참여 제한"),
    ("sbmsnDcmntCn", "documents", "제출 서류"),
    ("plcyAplyMthdCn", "application", "신청 방법"),
    ("aplyYmd", "period", "신청 기간"),
    ("srngMthdCn", "screening", "심사 방법"),
    ("etcMttrCn", "notes", "기타 안내"),
)


def text(row, field):
    value = row.get(field)
    if value is None:
        return ""
    if not isinstance(value, str):
        raise ValueError(f"{row.get('plcyNo')} · {field} 문자열 형식 확인 필요")
    return value


def available(value):
    return value.strip() not in {"", "-", "--", "–", "—"}


def document_status(value):
    """제출 서류 필드의 기재 상태만 표시한다. 실제 제출 의무는 판정하지 않는다."""
    if not available(value):
        return "missing"
    short = re.sub(r"\s+", "", value).rstrip(".")
    if short in {"해당없음", "없음", "제출서류없음"}:
        return "explicit_none"
    if len(short) <= 50 and re.fullmatch(
        r"(?:별도문의|.{0,36}(?:공고문?|붙임파일?|홈페이지|시군공모|지침).{0,20}"
        r"(?:참조|참고|따름|확인|확인해주시기바랍니다))", short
    ) and not re.search(r"신청서|증명서|계약서|확인서|등본|초본|영수증", short):
        return "reference"
    return "text"


def spans(raw):
    """원본 문자열 기준 [start, end) 좌표. 긴 필드는 줄 경계를 우선한다."""
    start = 0
    while start < len(raw):
        end = min(start + SIZE, len(raw))
        if end < len(raw):
            low = start + SIZE * 2 // 3
            boundary = raw.rfind("\n", low, end)
            if boundary == -1:
                boundary = raw.rfind(" ", low, end)
            if boundary != -1:
                end = boundary + 1
        if raw[start:end].strip():
            yield start, end
        if end == len(raw):
            break
        start = end - OVERLAP


def build_chunks(row):
    number = text(row, "plcyNo")
    title = text(row, "plcyNm").strip()
    if not re.fullmatch(r"[0-9]+", number) or not title:
        raise ValueError("정책번호 또는 정책명 확인 필요")
    common = {
        "source": "youth",
        "policy_id": f"youth-{number}",
        "plcy_no": number,
        "title": title,
        "organization": text(row, "sprvsnInstCdNm").strip(),
        "source_url": "https://www.youthcenter.go.kr/youngPlcyUnif/youngPlcyUnifDtl?plcyNo=" + number,
        "updated_at": text(row, "lastMdfcnDt"),
        "region_codes": [v.strip() for v in text(row, "zipCd").split(",") if v.strip()],
        # 코드와 0값의 의미를 추정하지 않고 원자료를 유지한다.
        "age_min_raw": text(row, "sprtTrgtMinAge"),
        "age_max_raw": text(row, "sprtTrgtMaxAge"),
        "age_limit_raw": text(row, "sprtTrgtAgeLmtYn"),
        "document_status": document_status(text(row, "sbmsnDcmntCn")),
    }
    chunks = []
    for field, kind, label in FIELDS:
        raw = text(row, field)
        if not available(raw):
            continue
        # 설명과 지원 내용이 같으면 더 구체적인 지원 내용 필드를 남긴다.
        if field == "plcyExplnCn" and raw.strip() == text(row, "plcySprtCn").strip():
            continue
        for start, end in spans(raw):
            quote = raw[start:end]
            digest = hashlib.sha256(quote.encode("utf-8")).hexdigest()
            chunks.append({
                **common,
                "chunk_id": f"youth-{number}:{field}:{start}:{digest}",
                "type": kind, "field": field, "label": label,
                "start": start, "end": end, "quote": quote,
            })
    if not chunks:
        raise ValueError(f"{number} · 검색할 원문이 없습니다.")
    return chunks


def make_text(chunk):
    """다음 임베딩 단계에서 사용한다. 원문 인용과 검색용 문맥을 분리한다."""
    return "\n".join(part for part in (
        chunk["title"], chunk["organization"], chunk["label"], chunk["quote"].strip()
    ) if part)


def convert(rows, policy_id=None):
    if not isinstance(rows, list) or not rows:
        raise ValueError("선별된 정책 배열이 비어 있거나 형식이 다릅니다.")
    numbers, result = set(), []
    for row in rows:
        if not isinstance(row, dict):
            raise ValueError("정책 객체 형식을 확인하세요.")
        number = text(row, "plcyNo")
        if number in numbers:
            raise ValueError(f"중복 정책번호 {number}")
        numbers.add(number)
        if policy_id is None or number == policy_id:
            result.extend(build_chunks(row))
    if not result:
        raise ValueError("선별 목록에서 해당 정책번호를 찾지 못했습니다.")
    if len({c["chunk_id"] for c in result}) != len(result):
        raise ValueError("중복된 청크 ID가 있습니다.")
    return result


def read(path):
    return json.loads(path.read_text(encoding="utf-8-sig"))


def save(path, chunks):
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as file:
        temp = Path(file.name)
    try:
        temp.write_text(json.dumps(chunks, ensure_ascii=False, indent=2), encoding="utf-8")
        if read(temp) != chunks:
            raise ValueError("저장 전 청크 대조 실패")
        temp.replace(path)
    finally:
        temp.unlink(missing_ok=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--policy-id", help="정책번호 1건 미리보기 (숫자 또는 youth-번호)")
    mode.add_argument("--save", action="store_true", help="전체 청크 파일 갱신")
    mode.add_argument("--verify", action="store_true", help="저장 파일과 현재 원문 대조")
    args = parser.parse_args()
    try:
        number = args.policy_id.removeprefix("youth-") if args.policy_id is not None else None
        chunks = convert(read(SOURCE), number)
        statuses = {c["policy_id"]: c["document_status"] for c in chunks}
        print(f"정책 {len(statuses):,}건 · 전체 검색 문서 {len(chunks):,}개")
        for label, count in Counter(c["label"] for c in chunks).items():
            print(f"  {label} {count:,}개")
        print(f"제출 서류 미기재 또는 빈 표시 {Counter(statuses.values())['missing']}건 · 원문 확인 필요")
        if args.save:
            save(OUTPUT, chunks)
            print("저장 완료", OUTPUT)
        elif args.verify:
            if read(OUTPUT) != chunks:
                raise ValueError("현재 원문과 저장된 청크가 다릅니다. 변경 사항 확인 후 --save 하세요.")
            print("전체 청크 원문 대조 완료")
        else:
            print("미리보기 · 파일 변경 없음")
            if number is None:
                print(json.dumps(chunks[0], ensure_ascii=False, indent=2))
            else:
                print(chunks[0]["policy_id"], chunks[0]["title"], chunks[0]["organization"])
                for c in chunks:
                    print(f"\n[{c['label']} · {c['field']} · {c['start']}~{c['end']}]")
                    print(c["quote"])
    except (ValueError, OSError) as exc:
        parser.error(str(exc))


if __name__ == "__main__":
    main()
