"""20단계. 사용자 조건으로 LH 검색 후보를 고른다. 자격을 판정하지 않는다.

python -m policy_agent.profile_router --sample --check-local
python -m policy_agent.profile_router --saved --ask --search
"""
import argparse
import asyncio
import json
import os
import sys
from getpass import getpass
from typing import Literal

import httpx
from pydantic import BaseModel, ConfigDict, Field, ValidationError

from app.orchestration.errors import CoordinationError
from policy_agent import (multi_query_retriever, newlywed_answer, policy_answer,
                          policy_evidence, profile_matcher, senior_benefit_answer,
                          single_parent_answer, youth_answer)
from policy_agent.elastic_client import create_client


class Facts(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    age: int | None = Field(default=None, ge=0, le=120)
    student: bool | None = None
    career: Literal["employed", "jobseeker", "artist", "none"] | None = None
    marriage: Literal["married", "planned", "none"] | None = None
    single_parent: bool | None = None
    housing_benefit: bool | None = None


QUESTIONS = {
    "age": ("현재 만 나이는 몇 살인가요?", ()),
    "marriage": ("현재 혼인 중이거나 혼인을 계획하고 있나요?",
                 (("혼인 중", "married"), ("혼인 예정", "planned"), ("둘 다 아님", "none"))),
    "student": ("대학 재학 중이거나 다음 학기 입학 또는 복학 예정인가요?", (("예", True), ("아니요", False))),
    "career": ("사회초년생으로 검토할 소득활동 유형이 있나요?",
               (("소득활동 중", "employed"), ("퇴직 후 구직급여", "jobseeker"),
                ("예술인", "artist"), ("해당 없음", "none"))),
    "single_parent": ("한부모가족으로 검토할까요?", (("예", True), ("아니요", False))),
    "housing_benefit": ("주거급여 수급권자 또는 수급자에 해당하나요?", (("예", True), ("아니요", False))),
}


def questions(facts):
    return [key for key in QUESTIONS if getattr(facts, key) is None
            and not (facts.marriage == "married" and key in ("student", "career"))]


def ask(facts):
    values = facts.model_dump()
    for key, (question, choices) in QUESTIONS.items():
        if key not in questions(Facts(**values)):
            continue
        print(question, " ".join(f"{i}. {label}" for i, (label, _) in enumerate(choices, 1)),
              "(Enter로 건너뛰기)", file=sys.stderr)
        while True:
            value = input().strip()
            if not value:
                break
            if value.isascii() and value.isdigit() and len(value) <= 3:
                number = int(value)
                if key == "age" and number <= 120:
                    values[key] = number
                    break
                if 1 <= number <= len(choices):
                    values[key] = choices[number - 1][1]
                    break
            print("표시된 번호 또는 만 나이를 입력하세요.", file=sys.stderr)
    return Facts(**values)


def classify(facts):
    """두 연습 공고의 연령 범위로 검색 순서만 정한다. 공고일 기준 재확인이 필요하다."""
    candidates = []

    def add(group, label, reason):
        candidates.append({"group": group, "label": label, "reason": reason})

    if facts.marriage == "married":
        add("newlywed", "신혼부부", "혼인 기간 또는 자녀 요건 확인 필요")
    elif facts.marriage == "planned":
        add("engaged", "예비신혼부부", "혼인 예정 및 입주 전 증명 시점 확인 필요")
    if facts.single_parent:
        add("single-parent", "한부모가족", "자녀 연령과 등본 확인 필요")
    if facts.housing_benefit:
        add("housing-benefit", "주거급여수급자", "주거급여 수급 증빙 확인 필요")
    if facts.marriage != "married":
        if facts.student:
            add("student", "대학생", "재학 또는 입·복학 예정")
        if facts.career and facts.career != "none":
            add("early-career", "사회초년생", "소득활동 기간과 제외 기간 확인 필요")
        if facts.age is not None and 19 <= facts.age <= 39:
            add("youth", "청년", "현재 만 나이 기준으로 우선 검토")
    if facts.age is not None and facts.age >= 65:
        add("senior", "고령자", "현재 만 나이 기준으로 우선 검토")
    return candidates


def student_bundle(result, *, sample, local, client):
    bundle = policy_evidence.attach(result, student=True, sample=sample, client=client)
    if not local:
        return bundle
    for entry in bundle["lh_evidence"].values():
        pan = entry.get("pan_id")
        if not pan:
            continue
        try:
            _, sources, missing = multi_query_retriever.check_local(pan)
        except (OSError, ValueError, KeyError, RuntimeError):
            entry["status"] = "error"
            continue
        if not any("학적" in s["labels"] for s in sources):
            entry["status"] = "unconfirmed"
            continue
        normalized = [dict(s, matches=[{"label": label} for label in s["labels"]]) for s in sources]
        entry.update(status="partial" if missing else "matched",
                     result=dict(pan_id=pan, sources=normalized, missing=missing))
    return bundle


def route(result, facts, group, *, sample=False, local=False, client=None, qwen=False):
    opts = dict(sample=sample, local=local, client=client)
    if group == "student":
        bundle = student_bundle(result, **opts)
        render = policy_answer.answer_bundle
    else:
        if group in ("youth", "early-career"):
            module = youth_answer
            opts.update(group=group, case=facts.career if group == "early-career" else None)
        elif group in ("newlywed", "engaged"):
            module = newlywed_answer
            opts.update(group=group)
        elif group == "single-parent":
            module = single_parent_answer
        elif group in ("senior", "housing-benefit"):
            module = senior_benefit_answer
            opts.update(group=group)
        else:
            raise ValueError("지원하지 않는 신청 계층입니다.")
        bundle, render = module.attach(result, **opts), module.answer
    # 모집 근거가 없는 경우 공통서류만으로 계층별 안내가 생성되는 것을 막는다.
    required = {"student": "학적", "youth": "청년 · 연령",
                "early-career": "사회초년생 · 종사 기간과 세 가지 유형 중 하나"}.get(group)
    if required:
        for entry in bundle["lh_evidence"].values():
            if entry["status"] in ("matched", "partial"):
                rows = entry["result"]["sources"]
                if not any(required in policy_answer.labels(s) for s in rows):
                    entry["status"] = "unconfirmed"
    return render(bundle, use_model=qwen and not local)["answers"]


def run_plan(result, facts, *, sample=False, local=False, client=None, qwen=False):
    policies = policy_evidence.policies(result)
    lh = [item for item in policies if policy_evidence.pan_from_id(item["id"])]
    candidates = classify(facts)
    mode = "local" if local else "elasticsearch" if client is not None else "plan"
    if lh and mode != "plan":
        selected = {**result, "data": {**result["data"], "policies": lh}}
        for candidate in candidates:
            candidate["answers"] = route(selected, facts, candidate["group"], sample=sample,
                                         local=local, client=client, qwen=qwen)
    return {"mode": mode, "sample": sample, "status": result["status"], "candidates": candidates,
            "lh_notices": [{"pan_id": policy_evidence.pan_from_id(p["id"]), "title": p["title"]} for p in lh],
            "questions": [QUESTIONS[k][0] for k in questions(facts)],
            "lh_count": len(lh), "other_count": len(policies) - len(lh),
            "notice": "검색 후보입니다. 공고일의 나이와 계층별 세부 자격은 원문을 확인하세요."}


def display(data):
    print("연습용" if data["sample"] else "저장 조건", "·", data["notice"])
    print(f"LH 추천 {data['lh_count']}건 · 기타 정책 {data['other_count']}건은 계층별 검색에서 제외")
    if data["status"] == "needs_input":
        print("희망 지역을 먼저 선택하세요.")
    if data["mode"] == "plan":
        for notice in data["lh_notices"]:
            print(f"- {notice['title']} · {notice['pan_id']}")
        print("후보 분류만 실행했습니다. 실제 공고 근거를 조회하려면 --search를 사용하세요.")
    if not data["candidates"]:
        print("현재 정보로 고른 계층이 없습니다. --ask로 추가 조건을 확인하세요.")
    for c in data["candidates"]:
        print(f"\n[{c['label']}] {c['reason']}")
        for item in c.get("answers", []):
            rows = item["sources"] + item.get("exemptions", [])
            labels = sum(len(s["matches"]) for s in rows)
            status = item["retrieval"]
            info = policy_evidence.MESSAGES.get(status, f"근거 {labels}/{labels + len(item['missing'])}")
            print(f"- {item['title']} · {info}")
            if item["missing"]:
                print("  미확인", ", ".join(item["missing"]))
            for tip in item["tips"]:
                print(f"  {tip['sentence']} [{tip['page']}쪽 · 근거 {tip['source_id']}]")
            if item["generation"] in ("filtered", "unavailable"):
                print("  Qwen", item.get("generation_error", item["generation"]))
            for check in item.get("evidence_checks", []):
                print(f"  고정 안내 · {check['sentence']} [{check['page']}쪽 · 근거 {check['source_id']}]")
    if data["questions"]:
        print("\n추가로 확인할 사항")
        for q in data["questions"]:
            print("-", q)


async def saved(args):
    spring = profile_matcher.origin(args.spring_origin)
    user, regions = await profile_matcher.load_saved(spring, getpass(f"{spring} 본인 로그인 토큰 입력: "))
    result = await profile_matcher.fetch_recommendations(spring, user, regions, limit=args.limit)
    return result, Facts(age=user.age_years)


def main():
    parser = argparse.ArgumentParser(description="LH 신청 계층 후보 선택과 근거 조회")
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--saved", action="store_true")
    mode.add_argument("--sample", action="store_true", help="서울공릉 우선, 기본 만 26세")
    parser.add_argument("--age", type=int, help="연습용 만 나이")
    parser.add_argument("--ask", action="store_true", help="추가 답변은 이번 실행에서만 사용")
    lookup = parser.add_mutually_exclusive_group()
    lookup.add_argument("--check-local", action="store_true")
    lookup.add_argument("--search", action="store_true", help="계층별 Elasticsearch 조회")
    parser.add_argument("--qwen", action="store_true", help="실시간 검색 후 안내문 생성")
    parser.add_argument("--json", action="store_true", help="원문과 작성 제외 근거를 포함한 JSON")
    parser.add_argument("--spring-origin", default=os.getenv("MARU_SPRING_ORIGIN", "http://127.0.0.1:8080"))
    parser.add_argument("--limit", type=int, choices=range(1, 21), default=1)
    args = parser.parse_args()
    if args.saved and (args.age is not None or args.check_local):
        parser.error("--age와 --check-local은 연습 모드 전용입니다.")
    if args.qwen and not args.search:
        parser.error("--qwen은 --search와 함께 사용하세요.")
    try:
        if args.sample:
            result = newlywed_answer.sample_profile(args.limit)
            facts = Facts(age=26 if args.age is None else args.age)
        else:
            result, facts = asyncio.run(saved(args))
        if args.ask:
            facts = ask(facts)
        has_lh = any(policy_evidence.pan_from_id(p["id"]) for p in policy_evidence.policies(result))
        if args.search and has_lh and classify(facts):
            with create_client(getpass("Elasticsearch 비밀번호 입력: ")) as client:
                data = run_plan(result, facts, sample=args.sample, client=client, qwen=args.qwen)
        else:
            data = run_plan(result, facts, sample=args.sample, local=args.check_local)
    except (CoordinationError, httpx.HTTPError, ValidationError, ValueError, OSError, EOFError) as exc:
        parser.error(f"{type(exc).__name__} · 입력값과 연결 설정을 확인하세요.")
    if args.json:
        print(json.dumps(data, ensure_ascii=False, indent=2))
    else:
        display(data)


if __name__ == "__main__":
    main()
