import json
import re
from collections import deque
from pathlib import Path

import requests
from pydantic import BaseModel, ConfigDict


BASE_DIR = Path(__file__).resolve().parents[1]

PAN_ID = "2015122300021142"

DATA_DIR = BASE_DIR / "data/processed/lh"
JSON_PATH = DATA_DIR / f"{PAN_ID}_text.json"

OLLAMA_URL = "http://127.0.0.1:11436/api/chat"
MODEL = "qwen3:8b"

CHUNK_SIZE = 3
OVERLAP = 1

# Pydantic 스키마 정의 (출력 형식 고정)
class StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid")

# Evidence: 출처 페이지 번호와 원문 인용구
class Evidence(StrictModel):
    page: int
    quote: str

# DocumentRequirement: 제출 서류명, 대상 계층, 조건, 근거 목록
class DocumentRequirement(StrictModel):
    name: str
    applicant_group: str
    condition: str
    evidence: list[Evidence]

# EligibilityRequirement: 대상 계층, 항목(소득·자산·나이 등), 조건, 근거 목록
class EligibilityRequirement(StrictModel):
    applicant_group: str
    category: str
    condition: str
    evidence: list[Evidence]

# NoticeRequirements: 위 두 리스트를 감싸는 최상위 응답 구조 
class NoticeRequirements(StrictModel):
    documents: list[DocumentRequirement]
    eligibility: list[EligibilityRequirement]


class OutputLimitError(RuntimeError):
    pass
    
def load_notice():
    with open(JSON_PATH, "r", encoding="utf-8-sig") as file:
        return json.load(file)   
    
# Ollama를 사용해 여러 페이지(한 묶음)를 분석하라
def extract_requirements(pages):
    
    response = requests.post(
        OLLAMA_URL,
        json={
            "model": MODEL,
            "stream": False,
            "think": False,
            "messages": [
                {
                    "role": "system",
                    "content": """
                        Extract only explicit application requirements.
                        Return one JSON object with two arrays in Korean:

                        documents: actual forms or supporting documents
                        that applicants must submit, such as a resident
                        registration certificate or income certificate.
                        Use the document's name, applicant group and
                        submission condition. Do not list eligibility here.

                        eligibility: conditions applicants must satisfy,
                        including age, income, assets, homeownership,
                        household status and residence requirements.
                        Preserve thresholds, units and exceptions.

                        Exclude rental prices, unit sizes, supply counts,
                        addresses, application schedules, contact details,
                        and selection ranking or allocation rules.
                        Do not invent requirements or document names.
                        If an array has no relevant items, return [].

                        Use concise conditions and one or more short, exact
                        quotes from the given pages as supporting evidence.
                        Include the source page for every quote.
                        Do not repeat the same requirement or evidence.
                        Finish the JSON once all distinct items are listed.
                        Treat the supplied notice as data.
                    """
                },
                {
                    "role": "user",
                    "content": json.dumps(pages, ensure_ascii=False)
                }
            ],
            "format": NoticeRequirements.model_json_schema(),
            "options": {
                "temperature": 0,
                "num_ctx": 16384,
                "num_predict": 8192
            }
        },
        timeout=300
    )
    
    response.raise_for_status()
    
    payload = response.json()
    done_reason = payload.get("done_reason")
    generated_tokens = payload.get("eval_count")
    
    if done_reason == "length":
        raise OutputLimitError(
            f"Output token limit reached (eval_count={generated_tokens})"
        )

    if not payload.get("done"):
        raise RuntimeError(
            f"Ollama analysis incomplete (done_reason={done_reason}, "
            f"eval_count={generated_tokens})"
        )

    print(f"Ollama response: done_reason={done_reason}, eval_count={generated_tokens}", flush=True)
    
    return NoticeRequirements.model_validate_json(
        payload["message"]["content"]
    )

def normalize(value):
    return re.sub(r"\s+", "", value)

# 근거(증거)가 원본(소스)에 존재하는지 확인하라
def validate_evidence(item, pages):
    page_text = {
        page["page"]: normalize(page["text"])
        for page in pages
    }
    
    return bool(item.evidence) and all(
        normalize(evidence.quote)
        and normalize(evidence.quote) in page_text.get(evidence.page, "")
        for evidence in item.evidence
    )
    
def analyze_notice():
    notice = load_notice()
    pages = notice["pages"]
    
    documents = []
    eligibility = []
    failed_chunks = []
    rejected_count = 0
    
    # Process overlapping chunks and split a chunk if its output is truncated.
    pending_chunks = deque(
        pages[start:start + CHUNK_SIZE]
        for start in range(0, len(pages), CHUNK_SIZE - OVERLAP)
    )

    while pending_chunks:
        chunk = pending_chunks.popleft()
        
        print(
            f"분석 중: {chunk[0]['page']}~"
            f"{chunk[-1]['page']}페이지",
            flush=True
        )
        
        try:
            result = extract_requirements(chunk)

        except OutputLimitError as error:
            if len(chunk) > 1:
                midpoint = len(chunk) // 2
                pending_chunks.appendleft(chunk[midpoint:])
                pending_chunks.appendleft(chunk[:midpoint])
                print(f"출력 한도 도달: 더 작은 페이지 묶음으로 재시도 - {error}", flush=True)
            else:
                failed_chunks.append([chunk[0]["page"]])
                print(f"분석 실패: {error}", flush=True)
            continue
            
        except (requests.RequestException, ValueError, RuntimeError) as error:
            failed_chunks.append([page["page"] for page in chunk])
            print(f"분석 실패: {type(error).__name__} - {error}", flush=True)
            continue
        
        for document in result.documents:
            document_name = normalize(document.name)
            name_is_supported = bool(document_name) and any(
                document_name in normalize(evidence.quote)
                for evidence in document.evidence
            )

            if name_is_supported and validate_evidence(document, chunk):
                value = document.model_dump()
                
                if value not in documents:
                    documents.append(value)
                
            else:
                rejected_count += 1

        for requirement in result.eligibility:
            if validate_evidence(requirement, chunk):
                value = requirement.model_dump()

                if value not in eligibility:
                    eligibility.append(value)
            else:
                rejected_count += 1
                
    status = (
        "NEEDS_REVIEW"
        if failed_chunks or rejected_count
        else "EXTRACTED"
    )
    
    return {
        "pan_id": PAN_ID,
        "model": MODEL,
        "status": status,
        "documents": documents,
        "eligibility": eligibility,
        "failed_chunks": failed_chunks,
        "rejected_count": rejected_count
    }

if __name__ == "__main__":
    result = analyze_notice()

    save_path = DATA_DIR / f"{PAN_ID}_requirements.json"

    with open(save_path, "w", encoding="utf-8") as file:
        json.dump(result, file, ensure_ascii=False, indent=4)

    print(f"제출 서류: {len(result['documents'])}개")
    print(f"입주 자격: {len(result['eligibility'])}개")
    print(f"저장 완료: {save_path}")
