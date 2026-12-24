import json
from pathlib import Path

from pypdf import PdfReader

BASE_DIR = Path(__file__).resolve().parents[1]

PAN_ID = "2015122300021142"

PDF_PATH = BASE_DIR / f"data/raw/lh/pdfs/{PAN_ID}.pdf"
SAVE_DIR = BASE_DIR / "data/processed/lh"

def extract_pdf_text():
    reader = PdfReader(PDF_PATH)
    
    pages = []
    
    for page_number, page in enumerate(reader.pages, start=1):
        text = (page.extract_text() or "").strip()
        
        pages.append({
            "page": page_number,
            "text": text,
            "status": "EXTRACTED" if text else "NEEDS_OCR"
        })
        
        print(f"{page_number}페이지: {len(text)}자 추출")
        
    result = {
        "pan_id": PAN_ID,
        "file_name": PDF_PATH.name,
        "page_count": len(reader.pages),
        "pages": pages
    }
    
    SAVE_DIR.mkdir(parents=True, exist_ok=True)

    save_path = SAVE_DIR / f"{PAN_ID}_text.json"

    with open(save_path, "w", encoding="utf-8") as file:
        json.dump(result, file, ensure_ascii=False, indent=4)

    print(f"텍스트 추출 완료: {save_path}")


if __name__ == "__main__":
    extract_pdf_text()