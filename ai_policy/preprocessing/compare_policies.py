import json
from pathlib import Path

# 경로 설정
RAW_DIR = Path("ai_policy") / "data" / "raw"
SAVE_DIR = Path("ai_policy") / "data" / "processed"

SAVE_DIR.mkdir(parents=True, exist_ok=True)

# 저장 파일 경로
MERGED_PATH = SAVE_DIR / "merged_policies.json"
DUPLICATE_PATH = SAVE_DIR / "duplicate_policies.json"

# 1. JSON 파일 읽기
def load_json(file_path):
    with open(file_path, "r", encoding="utf-8-sig") as f:
        return json.load(f)
    
def _comparison_fields(policy):
    # 수집 시점마다 달라질 수 있는 조회수는 비교에서만 제외한다.
    return {key: value for key, value in policy.items() if key != "inqCnt"}


# 2. JSON 파일 비교 및 중복 제거
def compare_policies():
    unique_policies = {}
    duplicate_policies = []
    
    total_count = 0
    
    # raw 폴더의 모든 JSON 파일 가져오기
    json_files = sorted(RAW_DIR.glob("*.json"))
    
    for file_path in json_files:
        
        policies = load_json(file_path)
        
        print(f"\n파일명: {file_path.name}")
        print(f"정책 개수: {len(policies)}")
        
        for policy in policies:
            
            policy_type = str(policy.get("mclsfNm") or "").strip()
            
            if not policy_type:
                print(f"정책 중분류 누락으로 제외: {policy.get('plcyNm')}")
                continue
            
            total_count += 1
            
            # 정책 고유번호 가져오기
            policy_id = policy.get("plcyNo")
            
            # 정책번호가 없는 경우 오류 표시
            if not policy_id:
                raise ValueError(f"{file_path.name}: 정책번호가 없습니다")
            
            # 이미 존재하는 정책인지 확인
            if policy_id in unique_policies:
                
                duplicate_policies.append({
                    "plcyNo": policy_id,
                    "plcyNm": policy.get("plcyNm"),
                    "original_file": unique_policies[policy_id]["source_file"],
                    "duplicate_file": file_path.name,
                    "same_content": (
                        _comparison_fields(unique_policies[policy_id]["data"])
                        == _comparison_fields(policy)
                    )
                })
                
            else:
                unique_policies[policy_id] = {
                    "source_file": file_path.name,
                    "data": policy
                }

    # 딕셔너리를 리스트로 변환
    merged_policies = [
        item["data"]
        for item in unique_policies.values()
    ]
    
    print("\n===== 비교 결과 =====")
    print(f"전체 정책: {total_count}개")
    print(f"중복 정책: {len(duplicate_policies)}개")
    print(f"최종 정책: {len(merged_policies)}개")
    
    return merged_policies, duplicate_policies

# 3. JSON 저장 함수
def save_json(data, save_path):
    
    with open(save_path, "w", encoding="utf-8-sig") as f:
        json.dump(data, f, ensure_ascii=False, indent=4)
        
    print(f"저장 완료: {save_path}")
    
# 4. 실행
if __name__ == "__main__":
    
    merged, duplicates = compare_policies()
    
    save_json(merged, MERGED_PATH)
    save_json(duplicates, DUPLICATE_PATH)
