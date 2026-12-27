"""LH 행복주택 공고의 화면용 요약을 생성합니다. 원본 분석 결과는 보존합니다."""
import argparse
import json
import re
import sys
from pathlib import Path


def compact(text):
    return re.sub(r"[\s·∙ㆍ]", "", text)


def resident_form(source, name):
    """공고에 적힌 발급 조건을 유지하고, 초본은 해당자 표시까지 확인합니다."""
    required = r"\[해당자만제출\]" if name == "주민등록표초본" else ""
    match = re.search(rf"{name}\((상세,)?전부표기\){required}", source)
    if not match:
        return None
    detail = "상세·" if match[1] else ""
    return f"{name}({detail}전부 표기)"


def read_targets(pages):
    """공급 대상 문장 뒤의 번호 제목과 하위 항목을 페이지 순서대로 읽습니다."""
    text = "\n".join(p["text"] for p in pages)
    start = re.search(r"사람에게\s*공급됩니다", text)
    if not start:
        return []

    groups = []
    # 각 쪽마다 번호 목록만 읽고 중간의 공통사항 안내는 건너뜁니다.
    listing = False
    for raw in text[start.end():].splitlines():
        line = raw.strip()
        heading = re.match(r"^([①-⑳])\s*([^:：]+)", line)
        if heading:
            if ord(heading[1]) != ord("①") + len(groups):
                break
            listing = True
            title = re.sub(r"\s*계층$", "", heading[2].strip())
            groups.append({"title": title, "members": []})
        elif listing:
            member = re.match(r"^-\s*([^:：]+)\s*[:：]", line)
            if member:
                groups[-1]["members"].append(member[1].strip())
            elif line.startswith(("■", "•", "※", "□")):
                listing = False
                if line.startswith("• 상기 신청자격"):
                    break
    return ["·".join(g["members"]) if g["members"] else g["title"] for g in groups]


def read_tables(pages):
    """표가 다음 페이지로 이어져도 구간을 유지합니다."""
    common, extra = {}, {}
    section = None
    for page in pages:
        active = section
        for line in page["text"].splitlines():
            text = compact(line)
            if re.match(r"^\d+\.\s*예비입주자", line.strip()):
                section = None
            if text.startswith("■"):
                if text == "■공통제출서류":
                    section = common
                elif text == "■공급대상자별추가제출서류":
                    section = extra
                else:
                    section = None
                active = section
            elif section is not None:
                # 표 두 개가 같은 쪽에 있으면 공통 표의 이어지는 행을 구분합니다.
                if section is extra and common and text == "주민등록표초본":
                    active = common
                active.setdefault(page["page"], []).append(line)
    return ({n: "\n".join(lines) for n, lines in common.items()},
            {n: "\n".join(lines) for n, lines in extra.items()})


def read_common(table):
    """확인한 표의 항목만 표시합니다. 발급 방법 안내는 제외합니다."""
    rows = []
    for number, text in table.items():
        source = compact(text)
        if "개인정보수집이용및제3자제공동의서" in source:
            rows.append("개인정보 수집·이용 및 제3자 제공 동의서")
        if "예비입주자중복선정불가사항확인서" in source:
            rows.append("예비입주자 중복선정 불가사항 확인서")
        form = resident_form(source, "주민등록표등본")
        if form:
            rows.append(form)
    return list(dict.fromkeys(rows))


def youth_forms(table):
    """사회초년생 표에서 세 유형에 공통으로 나오는 서류만 보완합니다."""
    for number, text in table.items():
        source = compact(text)
        if "청년계층" not in source:
            continue
        section = source.split("청년계층", 1)[1]
        section = re.split(r"신혼부부계층|주거약자|주거급여수급자", section, 1)[0]
        if "사회초년생" not in section:
            continue
        section = section.split("사회초년생", 1)[1]
        rows = re.split(r"\[[^\]]*구직급여수급자\]|\[예술인\]", section)
        if len(rows) != 3 or "소득이있는업무종사자" not in rows[0]:
            continue
        if all("국민연금가입증명서" in row and "전체이력" in row for row in rows):
            yield number, "국민연금 가입증명서", "전체 이력"
        if all("건강보험자격득실확인서" in row and "전체내역" in row for row in rows):
            yield number, "건강보험자격득실확인서", "전체 내역"


def build_lh_display(pages, documents):
    targets = read_targets(pages)
    common_table, extra_table = read_tables(pages)
    common = read_common(common_table)
    if not targets or not common or not extra_table:
        return None

    groups = {}
    def add(title, item):
        group = groups.setdefault(title, {"title": title, "items": []})
        if item not in group["items"]:
            group["items"].append(item)

    # 조건이 달린 항목은 공통 목록에서 빼고 별도 메뉴에 표시합니다.
    situations = "가구 구성·자산 등 상황별 서류"
    for number, text in common_table.items():
        source = compact(text)
        form = resident_form(source, "주민등록표초본")
        if form:
            add(situations, f"{form} — 해당자만 제출 · {number}쪽")
        if "가족관계증명서(상세)" in source:
            add(situations, f"가족관계증명서(상세) — 신청 유형과 가족관계에 따라 제출 · {number}쪽")
        if "주거급여수급자" in source and "작성제외" in source:
            for name in ("금융정보 등 제공 동의서", "자산 보유 사실확인서"):
                if compact(name) in source:
                    add(situations, f"{name} — 주거급여수급자로 신청 시 작성 제외 · {number}쪽")

    youth = next((t for t in targets if "청년" in t and "사회초년생" in t), None)
    student = next((t for t in targets if "대학생" in t and "취업준비생" in t), None)
    newlywed = next((t for t in targets if "신혼부부" in t), None)
    if student:
        for number, text in extra_table.items():
            source = compact(text)
            if "대학생계층대학생" in source and "재학증명서" in source:
                add(student, f"재학생 — 재학증명서 · {number}쪽")
            if "취업준비생" in source and "졸업증명서또는제적증명서" in source:
                add(student, f"취업준비생 — 졸업증명서 또는 제적증명서 · {number}쪽")
            if "입학예정자는입학증명서또는등록금납부확인서" in source:
                add(student, f"입학 예정자 — 입학증명서 또는 등록금납부확인서 · {number}쪽")
            if "복학예정자는휴학증명서및각서" in source and "복학후1개월이내" in source:
                add(student, f"복학 예정자 — 휴학증명서와 각서, 복학 후 1개월 이내 재학증명서 · {number}쪽")

    children = {}
    other = "그 밖의 대상별 서류"
    for doc in documents:
        name = doc["name"]
        label = doc.get("applicant_group", "").strip()
        condition = doc.get("condition", "")
        for evidence in doc.get("evidence", []):
            number = evidence["page"]
            text = extra_table.get(number, "")
            source = compact(text)
            if not text or compact(name) not in source:
                continue
            item = f"{name} — {condition} · {number}쪽" if condition else f"{name} · {number}쪽"
            if student and "대학생" in label and compact(name) == "재학증명서":
                # 원문에서 재학생·입학 예정자·복학 예정자를 구분해 표시한 경우만 중복 제거
                if f"재학생 — 재학증명서 · {number}쪽" in groups.get(student, {}).get("items", []):
                    continue
            if youth and "청년계층" in source and "사회초년생" in source:
                if "예술인" in label and "[예술인]" in source:
                    children.setdefault("예술인", []).append(item)
                    continue
                if "구직급여" in label and "구직급여수급자]" in source:
                    children.setdefault("구직급여 수급자", []).append(item)
                    continue
                if "청년" in label and "사회초년생" in label:
                    add(youth, item)
                    continue
            # 다른 항목은 원래 대상과 조건을 유지하고, 공통으로 올리지 않습니다.
            if newlywed and "예비신혼부부" in label and "예비신혼부부" in source:
                add(newlywed, f"예비신혼부부 — {item}")
                continue
            if label.startswith(("모든 신청자", "전체 신청자", "모집대상자 전원")):
                label = "제출 대상 확인 필요"
            if "가족관계가 단절" in label or "출생 신고" in label:
                add(situations, f"{label} — {item}")
            elif "소득 근거지" in label and youth and ("청년계층" in source or "신혼부부계층" in source):
                before_newlywed = source.split("신혼부부계층", 1)[0]
                if compact(name) in before_newlywed and "소득근거지" in before_newlywed:
                    children.setdefault("소득 근거지로 신청한 경우", []).append(item)
                else:
                    add(other, f"{label} — {item}")
            else:
                add(other, f"{label or '제출 대상 확인 필요'} — {item}")

    if youth:
        # AI 인용문 검증에서 빠진 서류도 원문 표의 세 행에서 직접 확인한 경우에만 표시
        for number, name, detail in youth_forms(extra_table):
            existing = groups.get(youth, {}).get("items", [])
            if not any(compact(item).startswith(compact(name)) for item in existing):
                add(youth, f"사회초년생 — {name}({detail}) · {number}쪽")

    if youth and children:
        groups.setdefault(youth, {"title": youth, "items": []})
        groups[youth]["children"] = [
            {"title": title, "items": list(dict.fromkeys(items))}
            for title, items in children.items()
        ]
    elif children:
        for title, items in children.items():
            for item in items:
                add(title, item)

    ordered = [groups.pop(key) for key in (youth, student, newlywed) if key in groups]
    ordered.extend(groups.values())
    return {
        "targets": targets,
        "common": common,
        "commonNote": "주요 서류 요약입니다. 서명 대상과 예외는 공고 원문을 확인하세요.",
        "groups": ordered,
        "sourcePages": {"common": list(common_table), "additional": list(extra_table)},
    }


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--pan-id", required=True)
    args = parser.parse_args()
    if not args.pan_id.isdigit():
        parser.error("공고 번호는 숫자만 입력하세요.")
    base = Path(__file__).resolve().parent
    data = next((p / "ai_policy/data" for p in (base, *base.parents)
                 if (p / "ai_policy/data").is_dir()), None)
    if data is None:
        parser.error("프로젝트의 ai_policy/data 폴더를 찾지 못했습니다.")
    notice = json.loads((data / "processed/lh" / f"{args.pan_id}_text.json").read_text(encoding="utf-8-sig"))
    result = json.loads((data / "lh_batch" / f"{args.pan_id}_requirements.json").read_text(encoding="utf-8-sig"))
    if notice["pan_id"] != result["pan_id"] or len(result["files"]) != 1:
        parser.error("같은 공고의 단일 PDF와 분석 결과를 사용하세요.")
    display = build_lh_display(notice["pages"], result["documents"])
    if display is None:
        parser.error("모집 대상이나 제출서류 표 형식을 확인해 주세요.")
    sys.stdout.reconfigure(encoding="utf-8")
    print(json.dumps(display, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
