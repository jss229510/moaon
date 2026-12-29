"""19-3. python -m policy_agent.single_parent_answer --sample --check-local"""
import argparse
import asyncio
import json
import os
from getpass import getpass

import httpx
from pydantic import ValidationError

from app.orchestration.errors import CoordinationError
from policy_agent import newlywed_answer, pdf_index, policy_answer, policy_evidence, profile_matcher
from policy_agent.applicant_groups import single_parent
from policy_agent.elastic_client import create_client


def lookup(pan, *, local=False, client=None):
    try:
        if local:
            found = single_parent.local(pan)
        elif client is None:
            raise ValueError("Elasticsearch 연결이 필요합니다.")
        elif not pdf_index.count(client, {"term": {"pan_id": pan}}):
            return {"status": "not_indexed"}
        else:
            found = single_parent.retrieve(client, pan)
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


def attach(recommendations, *, sample=False, local=False, client=None):
    bundle = policy_evidence.attach(recommendations, sample=sample)
    bundle.update(scope="single-parent", local=local)
    cache = {}
    for entry in bundle["lh_evidence"].values():
        pan = entry.get("pan_id")
        if pan:
            if pan not in cache:
                cache[pan] = lookup(pan, local=local, client=client)
            entry.update(cache[pan])
    return bundle


def answer(bundle, *, use_model=True):
    output = policy_answer.answer_bundle(bundle, use_model=use_model and not bundle["local"])
    output["mode"] = "local" if bundle["local"] else "elasticsearch"
    output["notice"] = ("LH 한부모가족 기준으로 선택한 항목입니다. 가산 기준과 상황별 서류는 "
                        "공고에서 본인에게 해당하는지 확인하세요.")
    for item in output["answers"]:
        entry = bundle["lh_evidence"].get(item["id"], {})
        if item["retrieval"] == "unconfirmed":
            item["checks"].insert(0, "한부모가족 모집 항목을 확인하지 못했습니다. 공고 원문을 확인하세요.")
        elif item["retrieval"] == "error":
            item["reason"] = entry["reason"]
        elif item["retrieval"] in ("matched", "partial"):
            item["planned"] = entry["result"]["planned"]
            item["confirmed"] = item["planned"] - len(item["missing"])
            # 공통 표의 부부 전용 문구로 잘못 유도하는 초안은 표시하지 않는다.
            labels = {s["id"]: policy_answer.labels(s)[0] for s in item["sources"]}
            tips = []
            for tip in item["tips"]:
                if any(word in tip["sentence"] for word in ("배우자", "혼인", "신혼", "맞벌이", "부부")):
                    continue
                label = labels[tip["source_id"]]
                tips.append({**tip, "sentence": f"{label} · {tip['sentence']}"})
            if item["tips"] and not tips:
                item["generation"] = "filtered"
            item["tips"] = tips
    return output


def main():
    parser = argparse.ArgumentParser(description="LH 행복주택 한부모가족 지원 조건과 제출 서류")
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--sample", action="store_true", help="서울공릉 우선, --limit 2로 원주태장8 추가")
    mode.add_argument("--saved", action="store_true")
    mode.add_argument("--region", action="append")
    parser.add_argument("--age", type=int)
    parser.add_argument("--limit", type=int, choices=range(1, 21), default=1)
    parser.add_argument("--spring-origin", default=os.getenv("MARU_SPRING_ORIGIN", "http://127.0.0.1:8080"))
    parser.add_argument("--check-local", action="store_true", help="로컬 공고만 대조")
    parser.add_argument("--no-llm", action="store_true", help="Qwen 생략. 온라인 검색에는 BGE-M3 필요")
    parser.add_argument("--json", action="store_true")
    parser.set_defaults(demo=False, lease_type=None, homeless=None, deposit_won=None, monthly_rent_won=None)
    args = parser.parse_args()
    if args.check_local and not args.sample:
        parser.error("--check-local은 --sample과 함께 사용하세요.")
    if args.age is not None and not args.region:
        parser.error("--age는 --region과 함께 사용하세요.")
    try:
        result = (newlywed_answer.sample_profile(args.limit) if args.sample
                  else asyncio.run(profile_matcher.run(args)))
        has_lh = any(policy_evidence.pan_from_id(p["id"]) for p in policy_evidence.policies(result))
        if args.check_local or not has_lh:
            bundle = attach(result, sample=args.sample, local=args.check_local)
        else:
            with create_client(getpass("Elasticsearch 비밀번호 입력: ")) as client:
                bundle = attach(result, sample=args.sample, client=client)
        output = answer(bundle, use_model=not args.no_llm)
    except CoordinationError as exc:
        parser.error(f"{exc.code} · Spring 정책 자료실을 확인하세요.")
    except (httpx.HTTPError, ValidationError, OSError, ValueError) as exc:
        parser.error(f"{type(exc).__name__} · 사용자 조건과 서비스 연결 설정을 확인하세요.")
    if args.json:
        print(json.dumps(output, ensure_ascii=False, indent=2))
    else:
        newlywed_answer.display(output)


if __name__ == "__main__":
    main()
