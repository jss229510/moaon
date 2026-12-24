import json
from pathlib import Path

import requests


BASE_DIR = Path(__file__).resolve().parents[1]

JSON_PATH = BASE_DIR / "data/raw/lh/notice_details.json"
SAVE_DIR = BASE_DIR / "data/raw/lh/pdfs"

PAN_ID = "2015122300021142"


with open(JSON_PATH, "r", encoding="utf-8-sig") as file:
    records = json.load(file)


record = next(
    item for item in records
    if item["notice"]["PAN_ID"] == PAN_ID
)

attachments = [
    attachment
    for block in record["detail"]
    for attachment in block.get("dsAhflInfo", [])
]

pdf = next(
    (
        item for item in attachments
        if item.get("SL_PAN_AHFL_DS_CD_NM") == "공고문(PDF)"
    ),
    None
)

if pdf is None:
    raise ValueError("모집공고 PDF가 없습니다.")


response = requests.get(pdf["AHFL_URL"], timeout=60)
response.raise_for_status()

if not response.content.startswith(b"%PDF"):
    raise ValueError("정상적인 PDF 파일이 아닙니다.")

SAVE_DIR.mkdir(parents=True, exist_ok=True)

save_path = SAVE_DIR / f"{PAN_ID}.pdf"
save_path.write_bytes(response.content)

print(f"PDF 다운로드 완료: {save_path}")