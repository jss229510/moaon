import json
from pathlib import Path

from psycopg.types.json import Jsonb

from ai_policy.loaders.load_policies import connect_db
from ai_policy.preprocessing.extract_lh_requirements import NoticeRequirements


DATA_DIR = (
    Path(__file__).resolve().parents[1]
    / "data/processed/lh"
)

UPDATE_SQL = """
UPDATE public.housing_policies
SET extracted_requirements = %s,
    updated_at = CURRENT_TIMESTAMP
WHERE source_code = 'lh'
  AND external_policy_id = %s
"""


def load_requirements(file_path):
    with open(file_path, "r", encoding="utf-8-sig") as file:
        data = json.load(file)

    NoticeRequirements.model_validate({
        "documents": data["documents"],
        "eligibility": data["eligibility"]
    })

    if data["status"] not in ("EXTRACTED", "NEEDS_REVIEW"):
        raise ValueError(f"Invalid extraction status: {file_path.name}")

    if data["failed_chunks"]:
        raise ValueError(f"Incomplete extraction: {file_path.name}")

    if file_path.name != f"{data['pan_id']}_requirements.json":
        raise ValueError(f"Invalid PAN_ID: {file_path.name}")

    return data


def load_lh_requirements():
    files = sorted(DATA_DIR.glob("*_requirements.json"))

    if not files:
        raise FileNotFoundError("No extracted requirements found.")

    rows = [load_requirements(file_path) for file_path in files]

    with connect_db() as conn:
        with conn.cursor() as cursor:
            for data in rows:
                cursor.execute(
                    UPDATE_SQL,
                    (
                        Jsonb(data),
                        data["pan_id"]
                    )
                )

                if cursor.rowcount != 1:
                    raise ValueError(
                        f"LH policy not found: {data['pan_id']}"
                    )

    print(f"Successfully loaded {len(rows)} LH policies.")


if __name__ == "__main__":
    load_lh_requirements()