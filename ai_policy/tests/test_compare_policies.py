import unittest
from pathlib import Path
from unittest.mock import patch

from ai_policy.preprocessing import compare_policies


class PolicyComparisonTest(unittest.TestCase):
    def test_only_view_count_is_ignored_and_original_is_preserved(self):
        policy = {"plcyNo": "001", "plcyNm": "월세 지원", "mclsfNm": "주거비 지원"}
        original = {**policy, "inqCnt": "1502"}
        duplicates = [
            {**policy, "inqCnt": "1503"},
            policy,
            {**policy, "inqCnt": "1503", "plcyNm": "전세 지원"},
        ]
        with patch.object(compare_policies, "RAW_DIR") as raw_dir, patch.object(
            compare_policies, "load_json", side_effect=[[original], duplicates]
        ):
            raw_dir.glob.return_value = [Path("housing.json"), Path("youth.json")]
            merged, report = compare_policies.compare_policies()

        self.assertEqual([row["same_content"] for row in report], [True, True, False])
        self.assertEqual(merged, [{**policy, "inqCnt": "1502"}])
        self.assertEqual(duplicates[0]["inqCnt"], "1503")
