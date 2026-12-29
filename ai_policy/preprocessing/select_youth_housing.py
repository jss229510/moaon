"""온통청년 정책을 주거 검색 후보, 검토, 제외로 분류한다. --save만 파일을 쓴다."""
import argparse
import csv
import json
import re
import unicodedata
from collections import Counter
from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]
SOURCE = ROOT / "ai_policy/data/processed/merged_policies.json"
DEST = ROOT / "ai_policy/data/processed/youth"
FIELDS = {
    "plcyExplnCn": "정책 설명", "plcySprtCn": "지원 내용", "addAplyQlfcCndCn": "추가 자격",
    "earnEtcCn": "소득 설명", "ptcpPrpTrgtCn": "참여 제한", "aplyYmd": "신청 기간",
    "plcyAplyMthdCn": "신청 방법", "sbmsnDcmntCn": "제출 서류",
}

# 제목의 직접적인 지원 목적과 본문에 한 번 언급된 소재를 구분한다.
HOUSING = re.compile(
    r"월세(?!번째)|전세(?!계(?!약)|대상)|주거(?!주)|주택|기숙사|학숙|학사관(?!리)|생활관(?!리)|모기지|"
    r"이사비|이사료|이사지원|이삿짐|이주비|중개보수|중개수수료|집수리|빈집|거주지원시설|"
    r"거주시설|공공임대|임대아파트|임차보증금|고시원|원룸|보금자리|[셰쉐]어하우스|청약통장"
)
BUSINESS = re.compile(
    r"농지|임대농장|임대형양식|어선|점포|상가임|사업장월?임|창업공간|창업자?임[대차]|"
    r"사업자임[대차]|기업.*임대료|창업.*입주기업|사무실|컵보증금"
)
HOME_USE = re.compile(r"거주지원시설|거주시설|주거공간|주거비|주거지임차|주거복합|주거결합|기숙사")
SECONDARY = {"주택및거주지", "전월세및주거급여지원", "기숙사"}


def clean(value):
    return unicodedata.normalize("NFKC", str(value or "")).strip()


def compact(value):
    return re.sub(r"\s+", "", clean(value))


def labels(value):
    return set(re.split(r"[,;/|]", compact(value)))


def classify(row):
    subcategories = labels(row.get("mclsfNm"))
    category = "주거" in labels(row.get("lclsfNm")) or bool(SECONDARY & subcategories)
    title = compact(row["plcyNm"])
    body = "\n".join(compact(row.get(key)) for key in ("plcyExplnCn", "plcySprtCn"))
    title_hit = HOUSING.search(title)
    body_hit = HOUSING.search(body)
    business = BUSINESS.search(title)
    if business or ("창업" in title and "창업공간" in body):
        if HOME_USE.search(title + "\n" + body) or (category and not title_hit and not body_hit):
            return "검토", "사업용과 주거용 혼합 가능"
        return "제외", "비주거용 임대·공간 또는 보증금"
    if title_hit:
        return "선별", f"정책명 · {title_hit[0]}"
    if "기숙사" in subcategories and "학사" in title:
        return "선별", "기숙사 분류 + 학사 운영"
    if category and "입주자모집" in title and "1인1호실" in body:
        return "선별", "주거 분류 + 입주자 모집 · 1인 1호실"
    if category and body_hit:
        return "선별", f"주거 분류 + 설명·지원 내용 · {body_hit[0]}"
    if category:
        return "검토", "주거 분류 · 직접 근거 확인 필요"
    if body_hit:
        return "검토", f"설명·지원 내용에만 등장 · {body_hit[0]}"
    if labels(row.get("plcyKywdNm")) & {"주거지원", "공공임대주택"}:
        return "검토", "주거 키워드만 일치"
    return "제외", "주거 지원 근거 부족"


def select(rows):
    if not isinstance(rows, list) or not rows:
        raise ValueError("비어 있지 않은 정책 배열이 필요합니다.")
    seen, selected, audit = set(), [], []
    for index, row in enumerate(rows, 1):
        if not isinstance(row, dict):
            raise ValueError(f"{index}번째 정책의 형식을 확인하세요.")
        number = row.get("plcyNo")
        if not isinstance(number, str) or not number.strip() or number != number.strip():
            raise ValueError(f"{index}번째 정책의 plcyNo를 확인하세요.")
        if number in seen:
            raise ValueError(f"중복 plcyNo {number} · 병합 파일을 확인하세요.")
        seen.add(number)
        if not isinstance(row.get("plcyNm"), str) or not row["plcyNm"].strip():
            raise ValueError(f"{number} 정책명 누락")
        decision, reason = classify(row)
        if decision == "선별":
            selected.append(row)  # 다음 단계에서 인용할 원본 필드와 정책번호를 그대로 보존
        audit.append((decision, reason, "youth:" + number, row["plcyNm"],
                      row.get("lclsfNm"), row.get("mclsfNm"), row.get("sprvsnInstCdNm"),
                      clean(row.get("plcyExplnCn"))[:160], clean(row.get("plcySprtCn"))[:160]))
    return selected, audit


def csv_cell(value):
    text = " ".join(str(value or "").split())
    return "'" + text if text.startswith(("=", "+", "-", "@")) else text


def save(directory, selected, audit):
    directory.mkdir(parents=True, exist_ok=True)
    (directory / "housing_policies.json").write_text(
        json.dumps(selected, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    with (directory / "selection.csv").open("w", encoding="utf-8-sig", newline="") as handle:
        writer = csv.writer(handle)
        writer.writerow(["판정", "근거", "출처:정책번호", "정책명", "대분류", "중분류", "주관기관", "설명 일부", "지원 내용 일부"])
        for record in sorted(audit, key=lambda r: {"검토": 0, "선별": 1, "제외": 2}[r[0]]):
            writer.writerow([csv_cell(cell) for cell in record])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--save", action="store_true", help="output/youth_rag의 선별 결과와 검토표 갱신")
    args = parser.parse_args()
    try:
        rows = json.loads(SOURCE.read_text(encoding="utf-8-sig"))
        selected, audit = select(rows)
        counts = Counter(r[0] for r in audit)
        print(f"전체 {len(rows):,}건 · 고유 정책번호 {len(rows):,}개")
        print(" · ".join(f"{key} {counts[key]:,}건" for key in ("선별", "검토", "제외")))
        print("선별 정책 중 각 필드에 값이 있는 건수")
        for key, label in FIELDS.items():
            print(f"  {label} ({key}) {sum(bool(clean(r.get(key))) for r in selected)}건")
        print("신청 기간과 개인 자격은 이 단계에서 판단하지 않습니다.")
        if args.save:
            save(DEST, selected, audit)
            print(f"저장 완료 · {DEST}")
        else:
            print("미리보기 · 파일 변경 없음")
    except (OSError, ValueError) as exc:
        parser.error(str(exc))


if __name__ == "__main__":
    main()
