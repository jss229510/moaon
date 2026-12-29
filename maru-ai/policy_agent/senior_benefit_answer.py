"""19-4. python -m policy_agent.senior_benefit_answer --sample --housing-benefit --check-local"""
import argparse
import asyncio
import json
import os
from getpass import getpass

import httpx
from pydantic import ValidationError

from app.orchestration.errors import CoordinationError
from policy_agent import newlywed_answer, pdf_index, policy_answer, policy_evidence, profile_matcher
from policy_agent.applicant_groups import senior_benefit as rules
from policy_agent.elastic_client import create_client


def lookup(pan, group, *, local=False, client=None):
    try:
        if local:
            found = rules.local(pan, group)
        elif client is None:
            raise ValueError("Elasticsearch 연결이 필요합니다.")
        elif not pdf_index.count(client, {"term": {"pan_id": pan}}):
            return {"status": "not_indexed"}
        else:
            found = rules.retrieve(client, pan, group)
        if found["pan_id"] != pan:
            return {"status": "mismatch"}
        if not found["route_found"] or not found["sources"]:
            return {"status": "unconfirmed"}
        # 작성 제외 근거는 Qwen과 일반 제출 목록에 보내지 않는다. 쪽과 인용 번호는 유지한다.
        exemptions = [s for s in found["sources"] if s["exempt"]]
        normal = [s for s in found["sources"] if not s["exempt"]]
        return {"status": "partial" if found["missing"] else "matched",
                "result": {**found, "sources": normal}, "exemptions": exemptions}
    except (httpx.HTTPError, OSError, ValueError, TypeError, KeyError, RuntimeError) as exc:
        reason = type(exc).__name__
        if isinstance(exc, httpx.HTTPStatusError):
            reason += f" HTTP {exc.response.status_code}"
        return {"status": "error", "reason": reason}


def attach(recommendations, group, *, sample=False, local=False, client=None):
    rules.plan(group)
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


def evidence_checks(group, sources):
    """검증된 해당 근거가 있을 때만 표시하는 고정 문구다. Qwen 초안과 구별한다."""
    prompts = {
        "senior": [
            ("고령자 · 기준일과 무주택 및 연령", "공고일 기준 연령과 무주택 요건을 확인하세요."),
            ("세대 소득 · 일반 기준과 1인 및 2인 가구", "세대원 수에 맞는 소득 기준을 확인하세요."),
        ],
        "housing-benefit": [
            ("주거급여수급자 · 기준일과 무주택", "공고일 기준 수급 자격과 무주택 요건을 확인하세요."),
            ("주거급여 수급자증명서", "주거급여 수급자증명서 제출 항목을 확인하세요."),
        ],
    }
    refs = {label: s for s in sources for label in policy_answer.labels(s)}
    return [{"sentence": text, "source_id": refs[label]["id"], "page": refs[label]["page"]}
            for label, text in prompts[group] if label in refs]


def answer(bundle, *, use_model=True):
    data = policy_answer.answer_bundle(bundle, use_model=use_model and not bundle["local"])
    data["mode"] = "local" if bundle["local"] else "elasticsearch"
    name = rules.GROUPS[bundle["scope"]]
    data["notice"] = (f"LH {name} 모집 항목을 조회했습니다. 상황별 서류와 세부 예외는 "
                      "본인에게 해당하는지 원문에서 확인하세요.")
    for item in data["answers"]:
        entry = bundle["lh_evidence"].get(item["id"], {})
        item["exemptions"] = []
        if item["retrieval"] == "unconfirmed":
            item["checks"].insert(0, f"{name} 모집 항목을 확인하지 못했습니다. 모집 여부를 원문에서 확인하세요.")
        elif item["retrieval"] == "error":
            item["reason"] = entry["reason"]
        elif item["retrieval"] in ("matched", "partial"):
            item["exemptions"] = entry["exemptions"]
            item["planned"] = entry["result"]["planned"]
            item["confirmed"] = item["planned"] - len(item["missing"])
            labels = {s["id"]: policy_answer.labels(s)[0] for s in item["sources"]}
            tips = []
            for tip in item["tips"]:
                text = "".join(tip["sentence"].split())
                if bundle["scope"] == "housing-benefit" and any(
                        word in text for word in ("금융정보", "자산", "소득기준", "고령자")):
                    continue
                tips.append({**tip, "sentence": f"{labels[tip['source_id']]} · {tip['sentence']}"})
            if item["tips"] and not tips:
                item["generation"] = "filtered"
            item["tips"] = tips
            if not tips:
                item["evidence_checks"] = evidence_checks(bundle["scope"], item["sources"])
    return data


def display(data):
    if data["mode"] == "local":
        print("로컬 대조 · Elasticsearch와 Ollama 호출 없음")
    print(data["notice"])
    if not data["answers"]:
        policy_answer.display(data)
        return
    if data["sample"]:
        print("연습용 추천 목록입니다. 실제 모집 여부는 공고에서 확인하세요.")
    for index, item in enumerate(data["answers"], 1):
        print(f"\n[{index}] {item['title']} · 신청 자격 확인 필요")
        if "planned" in item:
            excluded = len(item["exemptions"])
            note = f" · 작성 제외 근거 {excluded}건 포함" if excluded else ""
            print(f"{item['pan_id']} · 근거 확인 {item['confirmed']}/{item['planned']}{note}")
        elif item.get("pan_id"):
            print("LH 공고", item["pan_id"])
        if item["retrieval"] in policy_evidence.MESSAGES:
            print(policy_evidence.MESSAGES[item["retrieval"]], item.get("reason", ""))
        for reason in item["reasons"]:
            print("-", reason)
        if item["tips"]:
            print("\n먼저 확인할 사항 · Qwen 초안")
            for tip in item["tips"]:
                print(f"- {tip['sentence']} [{tip['page']}쪽 · 근거 {tip['source_id']}]")
        elif item["generation"] == "filtered":
            print("검증을 통과한 Qwen 안내문이 없어 원문을 표시합니다.")
        elif item["generation"] == "unavailable":
            print(f"Qwen 안내문 생성 실패 ({item.get('generation_error', '원인 미확인')}) · 원문을 표시합니다.")
        if item.get("evidence_checks"):
            print("먼저 확인할 사항 · 원문 기반 고정 안내")
            for check in item["evidence_checks"]:
                print(f"- {check['sentence']} [{check['page']}쪽 · 근거 {check['source_id']}]")
        if item["missing"]:
            print("근거 미확인", ", ".join(item["missing"]))
        for title, rows in (
            ("지원 조건", [s for s in item["sources"] if s["type"] == "eligibility"]),
            ("제출 서류 · 해당 시 제출 포함", [s for s in item["sources"] if s["type"] == "documents"]),
            ("작성 제외 · 주거급여수급자로 신청하는 경우", item["exemptions"]),
        ):
            if rows:
                print(f"\n{title}")
            for s in rows:
                label = " / ".join(policy_answer.labels(s))
                print(f"[{s['page']}쪽 · 근거 {s['id']}] {label}")
                quote = " ".join(s["quote"].split())
                if s["exempt"] and " * " in quote:
                    # 긴 일반 작성 안내는 JSON 원문에 보존하고 해당 예외를 우선 표시한다.
                    quote = quote.rsplit(" * ", 1)[1]
                print(" ", quote)
        if item["checks"]:
            print("\n추가 확인 사항")
            for check in item["checks"]:
                print("-", check)
        if not data["sample"]:
            for link in item["evidence"]:
                print("공식 자료", link["as_of"], link["url"])


def main():
    parser = argparse.ArgumentParser(description="LH 행복주택 고령자·주거급여수급자 원문 확인")
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--sample", action="store_true", help="서울공릉 우선, --limit 2로 원주태장8 추가")
    mode.add_argument("--saved", action="store_true")
    mode.add_argument("--region", action="append")
    group = parser.add_mutually_exclusive_group(required=True)
    for key, name in rules.GROUPS.items():
        group.add_argument("--" + key, dest="group", action="store_const", const=key, help=name)
    parser.add_argument("--age", type=int)
    parser.add_argument("--limit", type=int, choices=range(1, 21), default=1)
    parser.add_argument("--spring-origin", default=os.getenv("MARU_SPRING_ORIGIN", "http://127.0.0.1:8080"))
    parser.add_argument("--check-local", action="store_true", help="연습용 원문만 대조")
    parser.add_argument("--no-llm", action="store_true", help="Qwen 생략. 실시간 검색은 BGE-M3 사용")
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
