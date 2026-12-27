import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from ai_policy import lh_batch as batch
from ai_policy.preprocessing import extract_lh_requirements as lh
from ai_policy.preprocessing.lh_display import build_lh_display


def condition(page, amount="579,278", group="7인 이상 가구"):
    text = f"7인이상의 가구는 6인가구 기준소득금액에 추가 1인당 평균금액 {amount}원을 합산하여 산정"
    return dict(applicant_group=group, category="소득", condition=text + "한다.",
                evidence=[dict(page=page, quote=text)])


def document(page, name="주민등록표등본", group="신청자"):
    return dict(applicant_group=group, name=name, condition="입주 시 제출해야 함",
                evidence=[dict(page=page, quote=name + " 제출")])


class AccuracyTest(unittest.TestCase):
    def test_display_resident_forms_and_youth_subgroups(self):
        pages = [
            dict(page=1, text="사람에게 공급됩니다.\n① 대학생 계층\n- 대학생 : 재학\n"
                              "- 취업준비생 : 졸업\n② 청년 계층\n- 청년 : 연령\n- 사회초년생 : 근무"),
            dict(page=2, text="■ 공통 제출서류\n주민등록표등본\n(전부표기)\n"
                              "주민등록표초본\n(전부표기)\n[해당자만 제출]"),
            dict(page=3, text="■ 공급대상자별 추가 제출서류\n대학생 계층 대학생 재학증명서\n"
                              "청년 계층 사회초년생\n[소득이 있는 업무 종사자]\n"
                              "국민연금 가입증명서(전체 이력) 건강보험자격득실확인서(전체 내역)\n"
                              "[구직급여 수급자] 고용보험 수급자격증\n"
                              "국민연금 가입증명서(전체 이력) 건강보험자격득실확인서(전체 내역)\n"
                              "[예술인] 예술활동증명서\n"
                              "국민연금 가입증명서(전체 이력) 건강보험자격득실확인서(전체 내역)"),
        ]
        docs = [document(3, "재학증명서", "대학생 계층 (재학생)"),
                document(3, "예술활동증명서", "사회초년생 (예술인)"),
                document(3, "고용보험 수급자격증", "사회초년생 (구직급여 수급자)")]
        for detail in ("", "상세, "):
            with self.subTest(detail=detail):
                pages[1]["text"] = pages[1]["text"].replace("(전부표기)", f"({detail}전부표기)")
                display = build_lh_display(pages, docs)
                label = "상세·" if detail else ""
                self.assertEqual(display["common"], [f"주민등록표등본({label}전부 표기)"])
                groups = {g["title"]: g for g in display["groups"]}
                self.assertIn(f"주민등록표초본({label}전부 표기) — 해당자만 제출 · 2쪽",
                              groups["가구 구성·자산 등 상황별 서류"]["items"])
                self.assertEqual(groups["대학생·취업준비생"]["items"], ["재학생 — 재학증명서 · 3쪽"])
                youth = groups["청년·사회초년생"]
                self.assertEqual(len(youth["items"]), 2)
                self.assertEqual({c["title"] for c in youth["children"]}, {"예술인", "구직급여 수급자"})
                self.assertNotIn("예술인", groups)
                self.assertNotIn("그 밖의 대상별 서류", groups)

        # 특정 하위 유형에만 나온 서류를 상위 계층의 공통 서류로 올리지 않는다.
        pages[2]["text"] = pages[2]["text"].replace("국민연금 가입증명서(전체 이력)", "", 1)
        youth = build_lh_display(pages, docs)["groups"][0]
        self.assertEqual(youth["title"], "청년·사회초년생")
        self.assertEqual(len(youth["items"]), 1)
        self.assertIn("건강보험자격득실확인서", youth["items"][0])

    def test_asset_label_and_certificate_are_distinct(self):
        pages = [dict(page=1, text="자동차 제출, 자동차등록증 제출")]
        asset = lh.DocumentRequirement(**document(1, name="자동차"))
        self.assertEqual(lh.validate_document(asset, pages), (False, "NON_DOCUMENT_TERM"))
        certificate = lh.DocumentRequirement(**document(1, name="자동차등록증"))
        self.assertEqual(lh.validate_document(certificate, pages), (True, "VALID"))

    def test_submission_method_is_not_a_document(self):
        pages = [dict(page=1, text="등기우편 제출")]
        candidate = lh.DocumentRequirement(**document(1, name="등기우편"))
        self.assertEqual(lh.validate_document(candidate, pages), (False, "SUBMISSION_METHOD"))
        receipt = lh.DocumentRequirement(**document(1, name="등기우편 접수증"))
        pages[0]["text"] = "등기우편 접수증 제출"
        self.assertEqual(lh.validate_document(receipt, pages), (True, "VALID"))

    def test_formula_preserves_pages_and_different_limits(self):
        first = condition(6)
        second = condition(7, group="7 인 이상의 가구")
        second["category"] = "소득 산정 기준"
        second["condition"] = "6인가구 기준소득금액에 추가 1인당 평균금액 579,278원을 합산하여 산정합니다."
        third = condition(12)
        third["condition"] = third["condition"].replace("산정한다.", "산정할 것.")
        items = [first, second, third, condition(8, "589,278"), condition(10, group="맞벌이")]
        result = lh.merge_duplicates(items, "category")
        self.assertEqual(len(result), 3)
        self.assertEqual([e["page"] for e in result[0]["evidence"]], [6, 7, 12])
        self.assertEqual(len(first["evidence"]), 1)

    def test_document_groups_preserve_conditions_and_files(self):
        docs = [document(1), document(2, "주민등록등본"), document(1, group="배우자"),
                document(2, "주민등록표초본"), dict(document(1), file_id="2"),
                dict(document(1), condition="계약 시 제출")]
        merged = lh.merge_duplicates(docs, "name")
        self.assertEqual(len(merged), 5)
        self.assertEqual(len(merged[0]["evidence"]), 2)
        self.assertEqual([len(g) for g in lh.group_documents(merged)], [4, 1])

    def test_income_keeps_exceptions_and_separate_assets(self):
        text = ("3-1. 대학생 계층\n③ 월평균소득의 100퍼센트 이하\n"
                "※ 단, 1인인 경우 120퍼센트, 2인인 경우 110퍼센트 이하\n"
                "가구원수 월평균소득금액 기준\n자산은 별도 산정")
        raw = dict(applicant_group="대학생", category="소득", condition="기준 이하",
                   evidence=[dict(page=6, quote="가구원수 월평균소득금액 기준")])
        asset = dict(raw, category="자산", condition="자산은 별도 산정")
        out, _, replaced = lh.refine_results([dict(page=6, text=text)], [raw, asset], [])
        self.assertEqual(replaced, [raw])
        self.assertIn(asset, out)
        self.assertIn("1인인 경우 120퍼센트, 2인인 경우 110퍼센트", out[-1]["condition"])
        self.assertIsNone(lh.income_clause(dict(page=6, text=text + "\n3-2. 청년 계층")))

    def test_merge_tags_every_source_and_counts_rejections(self):
        base = dict(pan_id="42", model="m", status="NEEDS_REVIEW", page_count=1, empty_pages=[],
                    failed_chunks=[], documents=[document(1)], eligibility=[condition(1)],
                    rejected_items=[dict(reason="NO_EVIDENCE", pages=[1], type="document")],
                    rejected_count=1, replaced_items=[condition(1)])
        data = batch.combine_results("42", [("A", base), ("B", base)])
        self.assertEqual(data["rejection_reasons"], {"NO_EVIDENCE": 2})
        for rows in [data["replaced_items"], data["rejected_items"], data["document_groups"][0]]:
            self.assertEqual([r["file_id"] for r in rows], ["1", "2"])
        self.assertNotIn("file_id", base["documents"][0])
        with self.assertRaises(ValueError):
            batch.combine_results("42", [("A", dict(base, failed_chunks=[[1]]))])
        with self.assertRaises(ValueError):
            batch.combine_results("42", [("B", dict(base, rejected_count=119))])

    def test_chunk_cache_matches_text_and_supports_refresh(self):
        pages = [dict(page=1, text="원본")]
        result = lh.NoticeRequirements(documents=[], eligibility=[])
        with tempfile.TemporaryDirectory() as tmp, patch.object(
                lh, "extract_requirements", return_value=result) as extract:
            for refresh in [False, False, True]:
                self.assertEqual(batch.cached_extract(pages, Path(tmp), refresh), result)
            self.assertEqual(extract.call_count, 2)
            batch.cached_extract([dict(page=1, text="정정")], Path(tmp), False)
            self.assertEqual(extract.call_count, 3)
