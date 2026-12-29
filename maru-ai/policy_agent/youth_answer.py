"""청년 계층의 추천과 원문 대조. python -m policy_agent.youth_answer --sample --youth"""
import argparse
import asyncio
import json
import os
from getpass import getpass

import httpx
from pydantic import ValidationError

from app.orchestration.errors import CoordinationError
from policy_agent import pdf_index, policy_answer, policy_evidence, profile_matcher
from policy_agent.applicant_groups import youth
from policy_agent.elastic_client import create_client


def attach(recommendations, group, case=None, *, sample=False, client=None, local=False):
    """추천 순서와 공고 ID는 유지한다. 조회 실패와 서류 미확인을 구분한다."""
    topics = youth.plan(group, case)
    bundle = policy_evidence.attach(recommendations, sample=sample)
    bundle.update(scope=group, case=case, local=local)
    cache = {}
    for entry in bundle["lh_evidence"].values():
        pan = entry.get("pan_id")
        if not pan:
            continue
        if pan not in cache:
            try:
                if local:
                    found = youth.local(pan, topics)
                elif client is None:
                    raise ValueError("Elasticsearch 연결이 필요합니다.")
                elif not pdf_index.count(client, {"term": {"pan_id": pan}}):
                    cache[pan] = {"status": "not_indexed"}
                    entry.update(cache[pan])
                    continue
                else:
                    found = youth.retrieve(client, pan, group, case)
                status = "partial" if found["missing"] else "matched"
                if not found["sources"]:
                    status = "unconfirmed"
                cache[pan] = {"status": status, "result": found}
            except (httpx.HTTPError, OSError, ValueError, TypeError, KeyError, RuntimeError) as exc:
                reason = type(exc).__name__
                if isinstance(exc, httpx.HTTPStatusError):
                    reason += f" HTTP {exc.response.status_code}"
                cache[pan] = {"status": "error", "reason": reason}
        entry.update(cache[pan])
    return bundle


def answer(bundle, *, use_model=True):
    local = bundle["local"]
    data = policy_answer.answer_bundle(bundle, use_model=use_model and not local)
    data["case"] = bundle["case"]
    data["mode"] = "local" if local else "elasticsearch"
    data["notice"] = ("선택한 계층의 일부 항목입니다. 상황별 서류는 해당할 때만 확인하세요. "
                      "미확인 항목은 원문에서 직접 확인하세요.")
    for item in data["answers"]:
        entry = bundle["lh_evidence"].get(item["id"], {})
        if item["retrieval"] == "error":
            item["reason"] = entry["reason"]
        if item["retrieval"] in ("matched", "partial", "unconfirmed"):
            found = entry["result"]
            item["planned"] = found["planned"]
            item["missing"] = found["missing"]
            # 상황별 안내가 모든 사람에게 필요한 서류처럼 읽히지 않게 원문 분류를 붙인다.
            docs = {s["id"]: policy_answer.labels(s)[0] for s in item["sources"]
                    if s["type"] == "documents"}
            for tip in item["tips"]:
                if tip["source_id"] in docs:
                    tip["sentence"] = f"{docs[tip['source_id']]} · {tip['sentence']}"
    return data


def display(data):
    if data["mode"] == "local":
        print("로컬 대조 · Elasticsearch와 Ollama 호출 없음")
    group = youth.GROUPS[data["scope"]]
    if data["scope"] == "early-career":
        group += " · " + youth.CASES.get(data["case"], "세 가지 유형별 서류 비교")
    print("LH 조회 범위", group)
    print(data["notice"])
    for item in data["answers"]:
        if "planned" in item:
            n = item["planned"]
            print(f"{item['pan_id']} · 근거 확인 {n - len(item['missing'])}/{n}")
        if "reason" in item:
            print(f"{item.get('pan_id')} · {item['reason']}")
    policy_answer.display(data)


def main():
    parser = argparse.ArgumentParser(description="LH 청년·사회초년생 공고 근거 확인")
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--sample", action="store_true")
    mode.add_argument("--saved", action="store_true")
    mode.add_argument("--region", action="append")
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("--youth", dest="group", action="store_const", const="youth")
    group.add_argument("--early-career", dest="group", action="store_const", const="early-career")
    parser.add_argument("--case", choices=youth.CASES, help="사회초년생의 대상별 제출 서류만 세분화")
    parser.add_argument("--limit", type=int, choices=range(1, 21), default=1)
    parser.add_argument("--age", type=int)
    parser.add_argument("--spring-origin", default=os.getenv("MARU_SPRING_ORIGIN", "http://127.0.0.1:8080"))
    parser.add_argument("--check-local", action="store_true", help="--sample과 함께 로컬 JSON으로만 대조")
    parser.add_argument("--no-llm", action="store_true", help="Qwen 생략. 실시간 검색은 BGE-M3 사용")
    parser.add_argument("--json", action="store_true")
    parser.set_defaults(demo=False, lease_type=None, homeless=None, deposit_won=None, monthly_rent_won=None)
    args = parser.parse_args()
    if args.check_local and not args.sample:
        parser.error("--check-local은 --sample과 함께 사용하세요.")
    if args.case and args.group != "early-career":
        parser.error("--case는 --early-career와 함께 사용하세요.")
    if args.age is not None and not args.region:
        parser.error("--age는 --region과 함께 사용하세요.")
    try:
        result = (policy_evidence.sample_profile(args.limit) if args.sample
                  else asyncio.run(profile_matcher.run(args)))
        opts = dict(group=args.group, case=args.case, sample=args.sample, local=args.check_local)
        has_lh = any(policy_evidence.pan_from_id(p["id"]) for p in policy_evidence.policies(result))
        if args.check_local or not has_lh:
            bundle = attach(result, **opts)
        else:
            with create_client(getpass("Elasticsearch 비밀번호 입력: ")) as client:
                bundle = attach(result, client=client, **opts)
        data = answer(bundle, use_model=not args.no_llm)
    except CoordinationError as exc:
        parser.error(f"{exc.code} · Spring 정책 자료실을 확인하세요.")
    except (httpx.HTTPError, ValidationError, OSError, ValueError) as exc:
        parser.error(f"{type(exc).__name__} · 사용자 조건과 서비스 연결 설정을 확인하세요.")
    if args.json:
        print(json.dumps(data, ensure_ascii=False, indent=2))
    else:
        display(data)


if __name__ == "__main__":
    main()
