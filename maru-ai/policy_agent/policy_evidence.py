"""17단계. 프로필 추천 목록에 공고별 LH 검색 근거를 연결한다.

python -m policy_agent.policy_evidence --sample --preview
python -m policy_agent.policy_evidence --sample --student
python -m policy_agent.policy_evidence --region "서울 노원구" --age 26
python -m policy_agent.policy_evidence --saved --student --json
"""

import argparse
import asyncio
import json
import os
import re
from getpass import getpass

import httpx
from pydantic import ValidationError

from app.orchestration.errors import CoordinationError
from policy_agent import dual_retriever as dual
from policy_agent import multi_query_retriever as multi
from policy_agent import pdf_index
from policy_agent import profile_matcher as profile
from policy_agent.elastic_client import create_client


# 본인·부모 서명 등 계층별 예외를 전체 신청자에게 적용하지 않는다.
COMMON = (
    multi.Topic("공통 · 동의서", "개인정보 수집 이용 제3자 제공 동의서",
                r"개인정보\s*수집.{1,50}?동의서(?=\s*·\s*대상자)", "공통 제출서류"),
    *multi.DOCUMENTS[1:3],
)


def pan_from_id(policy_id):
    """Spring PolicyLibraryMapper의 lh-PAN_ID-AIS_TP_CD-제목 형식. 제목에서 숫자를 찾지 않는다."""
    match = re.fullmatch(r"lh-([0-9]+)(?:-[^-]*-.+)?", policy_id, re.S)
    return match[1] if match else None


def sample_profile(limit=5):
    """추천 연습용 고정 입력. 순위·접수 상태는 실제 Spring 조회 결과가 아니다."""
    _, raw = profile.demo()
    raw["targetRegions"] = ["강원 원주시", "서울 노원구"]
    rows = []
    for pan, region, title, published in (
        ("2015122300021185", "강원특별자치도", "원주태장8 행복주택 예비입주자 모집", "2026.12.15"),
        ("2015122300021142", "서울특별시", "서울공릉, 서울양원S1BL 행복주택 예비입주자 모집공고", "2026.12.22"),
    ):
        rows.append(dict(id=f"lh-{pan}-10-{title}", title=title, source="lh", region=region,
                         status="공고 확인", publishedAt=published, originalUrl="https://apply.lh.or.kr/"))
    return profile.recommend_profile(rows, *profile.from_onboarding(raw), limit=limit)


def policies(result):
    return result["data"]["policies"] if result["status"] == "ok" else []


def lookup(client, pan, topics):
    """공고가 미색인이면 임베딩 요청을 건너뛰고 이유를 남긴다."""
    try:
        if not pdf_index.count(client, {"term": {"pan_id": pan}}):
            return {"status": "not_indexed"}
        found = dual.retrieve(client, pan, topics)
        if found["pan_id"] != pan:
            return {"status": "mismatch"}
        if not found["sources"]:
            return {"status": "unconfirmed", "result": found}
        return {"status": "partial" if found["missing"] else "matched", "result": found}
    except httpx.HTTPStatusError as exc:
        return {"status": "error", "reason": f"{exc.request.url.path} HTTP {exc.response.status_code}"}
    except (httpx.RequestError, OSError, ValueError, KeyError, TypeError, RuntimeError) as exc:
        return {"status": "error", "reason": type(exc).__name__}


def attach(result, *, client=None, student=False, sample=False):
    """추천 DTO와 순위를 보존하고 근거만 ID별로 분리한다. 캐시는 이번 호출에서만 사용한다."""
    topics = multi.CONDITIONS + multi.DOCUMENTS if student else COMMON
    extra, cache = {}, {}
    for item in policies(result):
        key = item["id"]
        if not key.startswith("lh-"):
            continue
        pan = pan_from_id(key)
        if not pan:
            extra[key] = {"status": "bad_id"}
            continue
        if pan not in cache:
            cache[pan] = {"status": "preview"} if client is None else lookup(client, pan, topics)
        extra[key] = {"pan_id": pan, **cache[pan]}
    return {"sample": sample, "scope": "student" if student else "common",
            "recommendations": result, "lh_evidence": extra}


MESSAGES = {
    "bad_id": "LH 공고 번호를 확인할 수 없습니다.",
    "preview": "검색 예정 · 미리보기에서는 Elasticsearch를 호출하지 않습니다.",
    "not_indexed": "이 공고의 PDF 원문이 아직 색인되지 않았습니다.",
    "mismatch": "검색된 공고 번호가 달라 근거를 제외했습니다.",
    "unconfirmed": "선택한 항목의 원문 근거를 확인하지 못했습니다.",
    "error": "근거 조회 실패 · 추천 목록은 유지했습니다.",
}


def display(bundle):
    if bundle["sample"]:
        print("연습용 추천 목록 · 실제 접수 상태와 순위는 Spring에서 확인하세요.")
    result = bundle["recommendations"]
    if result["status"] != "ok":
        print("희망 거주 지역을 먼저 선택하세요." if result["status"] == "needs_input"
              else "현재 조건에 맞는 정책 후보가 없습니다.")
        return
    print("LH 조회 범위", "대학생 조건·서류 10개 항목" if bundle["scope"] == "student" else "공통 서류 3개 항목")
    for i, item in enumerate(policies(result), 1):
        print(f"\n[{i}] {item['title']} · 신청 자격 확인 필요")
        for check in item["checks"]:
            print("-", check)
        if not bundle["sample"]:
            for link in item["evidence"]:
                print("공식 자료", link["as_of"], link["url"])
        entry = bundle["lh_evidence"].get(item["id"])
        if not entry:
            continue
        print("LH 공고", entry.get("pan_id", "미확인"))
        if entry["status"] in MESSAGES:
            print(MESSAGES[entry["status"]], entry.get("reason", ""))
        if "result" in entry:
            dual.display(entry["result"])
    if not bundle["lh_evidence"]:
        print("\n추천 목록에 LH 공고가 없어 PDF 검색을 생략했습니다.")
    print("\n공통 서류의 서명 대상, 추가 서류, 예외는 공고별로 확인하세요.")


def main():
    parser = argparse.ArgumentParser(description="희망 지역 기반 추천 + LH 공고 근거 조회")
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--sample", action="store_true", help="두 공고의 연습용 추천 입력으로 실행")
    mode.add_argument("--saved", action="store_true", help="Spring에 저장한 본인 조건")
    mode.add_argument("--region", action="append", help="희망 지역. 여러 개는 옵션을 반복")
    parser.add_argument("--age", type=int)
    parser.add_argument("--lease-type", choices=["MONTHLY", "JEONSE"])
    parser.add_argument("--homeless", choices=["yes", "no"])
    parser.add_argument("--deposit-won", type=int)
    parser.add_argument("--monthly-rent-won", type=int)
    parser.add_argument("--spring-origin", default=os.getenv("MARU_SPRING_ORIGIN", "http://127.0.0.1:8080"))
    parser.add_argument("--limit", type=int, choices=range(1, 21), default=5)
    parser.add_argument("--student", action="store_true", help="대학생 계층 근거를 명시적으로 조회")
    parser.add_argument("--preview", action="store_true", help="추천과 공고 번호만 확인")
    parser.add_argument("--json", action="store_true")
    parser.set_defaults(demo=False)  # profile_matcher.run의 기존 실행 규격
    args = parser.parse_args()
    if not args.region and any(v is not None for v in (
            args.age, args.lease_type, args.homeless, args.deposit_won, args.monthly_rent_won)):
        parser.error("수동 조건은 --region과 함께 사용하세요.")
    try:
        result = sample_profile(args.limit) if args.sample else asyncio.run(profile.run(args))
        options = dict(student=args.student, sample=args.sample)
        if args.preview or not any(pan_from_id(p["id"]) for p in policies(result)):
            bundle = attach(result, **options)
        else:
            try:
                with create_client(getpass("Elasticsearch 비밀번호 입력: ")) as client:
                    bundle = attach(result, client=client, **options)
            except OSError:
                bundle = attach(result, **options)
                for entry in bundle["lh_evidence"].values():
                    if entry["status"] == "preview":
                        entry.update(status="error", reason="Elasticsearch 인증서 경로를 확인하세요.")
    except CoordinationError as exc:
        parser.error(f"{exc.code} · Spring 정책 자료실을 확인하세요.")
    except httpx.HTTPStatusError as exc:
        parser.error(f"온보딩 조회 HTTP {exc.response.status_code} · 본인 로그인 상태를 확인하세요.")
    except httpx.RequestError:
        parser.error("Spring 서버 연결 상태를 확인하세요.")
    except ValidationError:
        parser.error("지역·나이·예산 입력을 확인하세요.")
    except ValueError as exc:
        parser.error(str(exc))
    if args.json:
        print(json.dumps(bundle, ensure_ascii=False, indent=2))
    else:
        display(bundle)


if __name__ == "__main__":
    main()
