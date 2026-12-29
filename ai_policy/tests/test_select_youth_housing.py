import csv
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from ai_policy.preprocessing.select_youth_housing import classify, save, select


def policy(name, number="00012", **fields):
    return {"plcyNo": number, "plcyNm": name, **fields}


class HousingSelectionTest(unittest.TestCase):
    def test_non_housing_category_with_direct_housing_support(self):
        for title in ("신혼부부 전세자금 대출이자 지원", "청년 이사비 지원", "주거급여 분리지급", "전세 계약 상담"):
            with self.subTest(title=title):
                self.assertEqual(classify(policy(title, lclsfNm="복지문화"))[0], "선별")

    def test_category_and_body(self):
        row = policy("정착 지원", lclsfNm="교육, 주거", plcySprtCn="주택 임차료 지원")
        self.assertEqual(classify(row)[0], "선별")

    def test_dorm_and_room(self):
        self.assertEqual(classify(policy("남명학사 운영비", mclsfNm="기숙사"))[0], "선별")
        row = policy("정기 입주자 모집", lclsfNm="주거", plcySprtCn="1인 1호실 무료 제공")
        self.assertEqual(classify(row)[0], "선별")

    def test_category_alone_is_weak(self):
        self.assertEqual(classify(policy("철도 교통비 지원", lclsfNm="주거"))[0], "검토")

    def test_business_lease(self):
        for title in ("공공임대주택 청년창업공간 입주기업 모집", "청년 농지 임차료", "1회용컵 보증금제"):
            with self.subTest(title=title):
                self.assertEqual(classify(policy(title))[0], "제외")

    def test_mixed_use(self):
        row = policy("창업공간 임대", plcySprtCn="사무실 및 주거공간 제공")
        self.assertEqual(classify(row)[0], "검토")

    def test_weak_evidence(self):
        self.assertEqual(classify(policy("장학금", plcyKywdNm="보조금,주거지원"))[0], "검토")
        self.assertEqual(classify(policy("취업 지원", plcySprtCn="주거비 포함"))[0], "검토")

    def test_unrelated_words(self):
        row = policy("제주 거주 청년", plcySprtCn="9월 세 번째 토요일 전 세계 행사")
        self.assertEqual(classify(row)[0], "제외")

    def test_same_title_preserves_ids_and_original_fields(self):
        rows = [policy("청년월세 지원", n, sbmsnDcmntCn=None, aplyYmd="20250101 ~ 20250201")
                for n in ("001", "002")]
        chosen, audit = select(rows)
        self.assertEqual(chosen, rows)
        self.assertEqual([row[2] for row in audit], ["youth:001", "youth:002"])

    def test_invalid_input(self):
        for rows in ([], {}, [None], [{}], [policy("청년월세 지원", " ")],
                     [policy("")], [policy("월세"), policy("전세")]):
            with self.subTest(rows=rows), self.assertRaises(ValueError):
                select(rows)

    def test_exports(self):
        rows = [policy("청년 월세", plcySprtCn="  =2+3"), policy("취업 지원", "2"),
                policy("교통비", "3", lclsfNm="주거")]
        with TemporaryDirectory(dir=Path.cwd()) as tmp:
            dest = Path(tmp)
            save(dest, *select(rows))
            raw = json.loads((dest / "housing_policies.json").read_text(encoding="utf-8"))
            self.assertEqual(raw, rows[:1])
            with (dest / "selection.csv").open(encoding="utf-8-sig", newline="") as f:
                audit = list(csv.DictReader(f))
            self.assertEqual([r["판정"] for r in audit], ["검토", "선별", "제외"])
            self.assertEqual(audit[1]["지원 내용 일부"], "'=2+3")


if __name__ == "__main__":
    unittest.main()
