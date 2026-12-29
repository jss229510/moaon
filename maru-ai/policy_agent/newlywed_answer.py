"""19-2. python -m policy_agent.newlywed_answer --sample --engaged --check-local"""
import argparse
import asyncio
import json
import os
from getpass import getpass

import httpx
from pydantic import ValidationError

from app.orchestration.errors import CoordinationError
from policy_agent import pdf_index, policy_answer, policy_evidence, profile_matcher
from policy_agent.applicant_groups import newlywed
from policy_agent.elastic_client import create_client


def sample_profile(limit):
    """연습용으로만 서울공릉을 먼저 보여준다. 원주태장8은 모집 절 미확인 대조용."""
    result = policy_evidence.sample_profile(2)
    rows = policy_evidence.policies(result)
    rows.sort(key=lambda item: policy_evidence.pan_from_id(item["id"]) != "2015122300021142")
    del rows[limit:]
    return result


def lookup(pan, group, *, local=False, client=None):
    try:
        if local:
            found = newlywed.local(pan, group)
        else:
            if client is None:
                raise ValueError("Elasticsearch 연결이 필요합니다.")
            if not pdf_index.count(client, {"term": {"pan_id": pan}}):
                return {"status": "not_indexed"}
            found = newlywed.retrieve(client, pan, group)
        if found["pan_id"] != pan:
            return {"status": "mismatch"}
        if not found["route_found"] or not found["sources"]:
            return {"status": "unconfirmed"}
        return {"status": "partial" if found["missing"] else "matched", "result": found}
    except (httpx.HTTPError, OSError, ValueError, TypeError, KeyError, RuntimeError) as exc:
        reason = type(exc).__name__
        if isinstance(exc, httpx.HTTPStatusError):
            reason += f" HTTP {exc.response.status_code}"
        return {"status": "error", "reason": reason}


def attach(recommendations, group, *, sample=False, local=False, client=None):
    newlywed.plan(group)
    bundle = policy_evidence.attach(recommendations, sample=sample)
    bundle.update(scope=group, local=local)
    cache = {}
    for entry in bundle["lh_evidence"].values():
        pan = entry.get("pan_id")
        if pan:
            if pan not in cache:
                cache[pan] = lookup(pan, group, local=local, client=client)
            entry.update(cache[pan])
    return bundle


def answer(bundle, *, use_model=True):
    local = bundle["local"]
    output = policy_answer.answer_bundle(bundle, use_model=use_model and not local)
    output["mode"] = "local" if local else "elasticsearch"
    label = newlywed.GROUPS[bundle["scope"]]
    output["notice"] = (f"LH {label} 기준으로 선택한 항목입니다. 출생자녀 가산, 예외와 "
                        "추가 서류는 공고 원문을 확인하세요.")
    for item in output["answers"]:
        entry = bundle["lh_evidence"].get(item["id"], {})
        if item["retrieval"] == "unconfirmed":
            item["checks"].insert(0, f"{label} 모집 항목을 확인하지 못했습니다. 모집 여부를 원문에서 확인하세요.")
        elif item["retrieval"] == "error":
            item["reason"] = entry.get("reason", "조회 실패")
        elif item["retrieval"] in ("matched", "partial"):
            found = entry["result"]
            item["planned"] = found["planned"]
            item["confirmed"] = found["planned"] - len(found["missing"])
            # 상황별 서류의 조건과 신청/입주 전 시점을 모델 안내에도 함께 표시한다.
            labels = {s["id"]: policy_answer.labels(s)[0] for s in item["sources"] if s["type"] == "documents"}
            for tip in item["tips"]:
                if tip["source_id"] in labels:
                    tip["sentence"] = f"{labels[tip['source_id']]} · {tip['sentence']}"
    return output


def display(output):
    if output["mode"] == "local":
        print("로컬 대조 · Elasticsearch와 Ollama 호출 없음")
    print(output["notice"])
    for item in output["answers"]:
        if "planned" in item:
            print(f"{item['pan_id']} · 근거 확인 {item['confirmed']}/{item['planned']}")
        elif "reason" in item:
            print(item.get("pan_id"), item["reason"])
    policy_answer.display(output)


def main():
    parser = argparse.ArgumentParser(description="신혼부부·예비신혼부부 LH 모집 근거 확인")
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--sample", action="store_true", help="서울공릉 우선, --limit 2로 원주태장8 추가")
    mode.add_argument("--saved", action="store_true")
    mode.add_argument("--region", action="append")
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("--newlywed", dest="group", action="store_const", const="newlywed", help="신혼부부")
    group.add_argument("--engaged", dest="group", action="store_const", const="engaged", help="예비신혼부부")
    parser.add_argument("--age", type=int)
    parser.add_argument("--limit", type=int, choices=range(1, 21), default=1)
    parser.add_argument("--spring-origin", default=os.getenv("MARU_SPRING_ORIGIN", "http://127.0.0.1:8080"))
    parser.add_argument("--check-local", action="store_true", help="연습용 원문만 대조")
    parser.add_argument("--no-llm", action="store_true", help="Qwen 생략. 온라인 검색에는 BGE-M3 필요")
    parser.add_argument("--json", action="store_true")
    parser.set_defaults(demo=False, lease_type=None, homeless=None, deposit_won=None, monthly_rent_won=None)
    args = parser.parse_args()
    if args.check_local and not args.sample:
        parser.error("--check-local은 --sample과 함께 사용하세요.")
    if args.age is not None and not args.region:
        parser.error("--age는 --region과 함께 사용하세요.")
    try:
        result = sample_profile(args.limit) if args.sample else asyncio.run(profile_matcher.run(args))
        has_lh = any(policy_evidence.pan_from_id(p["id"]) for p in policy_evidence.policies(result))
        if args.check_local or not has_lh:
            bundle = attach(result, args.group, sample=args.sample, local=args.check_local)
        else:
            with create_client(getpass("Elasticsearch 비밀번호 입력: ")) as client:
                bundle = attach(result, args.group, sample=args.sample, client=client)
        output = answer(bundle, use_model=not args.no_llm)
    except CoordinationError as exc:
        parser.error(f"{exc.code} · Spring 정책 자료실을 확인하세요.")
    except (httpx.HTTPError, ValidationError, OSError, ValueError) as exc:
        parser.error(f"{type(exc).__name__} · 사용자 조건과 서비스 연결 설정을 확인하세요.")
    if args.json:
        print(json.dumps(output, ensure_ascii=False, indent=2))
    else:
        display(output)


if __name__ == "__main__":
    main()
