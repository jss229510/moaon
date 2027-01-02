"""프로필 추천 순서를 유지하면서 LH와 온통청년의 원문을 각각 조회한다."""
import argparse
import asyncio
import json
import os
import re
import time
from contextlib import nullcontext
from getpass import getpass

import httpx

from app.orchestration.errors import CoordinationError
from app.orchestration.models import PolicyResult
from policy_agent import matching, pdf_retriever, policy_evidence, profile_matcher, profile_router, selected_home
from policy_agent import youth_policy_answer as youth
from policy_agent.elastic_client import create_client


QUESTIONS = {"benefit": "지원 내용과 지원 한도는 무엇인가요?",
             "eligibility": "신청 자격과 참여 제한은 무엇인가요?",
             "documents": "제출 서류는 무엇인가요?"}
ERRORS = (httpx.HTTPError, OSError, RuntimeError, ValueError, KeyError, TypeError)


def recommend(rows, user, targets, *, home=None, limit=5, topic=None, topic_required=False, excluded_topics=()):
    """선택 매물이 있으면 기존 매물 추천기를 사용한다."""
    if not 1 <= limit <= 20:
        raise ValueError("추천 개수는 1~20으로 지정하세요.")
    if home is None:
        return profile_matcher.recommend_profile(rows, user, targets, limit=limit)
    items = matching.recommend(rows, home, user, limit=limit, topic=topic, topic_required=topic_required, excluded_topics=excluded_topics)
    if not items:
        return dict(status="empty", data=None, missing_fields=[])
    return dict(status="ok", data=PolicyResult(policies=items).model_dump(mode="json"), missing_fields=[])


def sample(limit=5):
    _, raw = profile_matcher.demo()
    user, targets = profile_matcher.from_onboarding(raw)
    title = "서울공릉, 서울양원S1BL 행복주택 예비입주자 모집공고"
    number = "20261021005400214208"
    rows = [
        dict(id=f"lh-2015122300021142-10-{title}", title=title, source="lh", region="서울특별시",
             status="공고 확인", publishedAt="2026.12.22", originalUrl="https://apply.lh.or.kr/"),
        dict(id="youth-" + number, title="2026 청년 월세 지원", source="youth", region="서울특별시",
             eligibility="연령: 19~39세", status="공고 확인", updatedAt="2026-10-22",
             originalUrl="https://www.youthcenter.go.kr/youngPlcyUnif/youngPlcyUnifDtl?plcyNo=" + number),
    ]
    return recommend(rows, user, targets, limit=limit), user


async def saved(args):
    spring = profile_matcher.origin(args.spring_origin)
    rows, user, targets, home, info = await selected_home.load(
        spring, getpass(f"{spring} 본인 로그인 토큰 입력: "), use_home=args.home)
    if "missing" in info:
        result = dict(status="needs_input", data=None, missing_fields=[info["missing"]])
    else:
        result = recommend(rows, user, targets, home=home, limit=args.limit)
    result["basis"] = info
    return result, user


def source(key):
    if policy_evidence.pan_from_id(key):
        return "lh"
    if re.fullmatch(r"youth-[0-9]{20}", key):
        return "youth"
    return "unknown"


def youth_details(client, key, kind, lease_type, qwen):
    # 생년월일·주소·예산은 검색 문장에 넣지 않는다.
    contract = {"JEONSE": "전세", "MONTHLY": "월세"}.get(lease_type, "")
    query = QUESTIONS[kind]
    if contract and kind == "benefit":
        query = f"{contract} 계약 시 " + query
    result = youth.answer(client, query, policy_id=key, kind=kind, preview=not qwen, top_k=5)
    if not result["items"]:
        return dict(retrieval="unconfirmed", notice=result["notice"])
    if len(result["items"]) != 1 or result["items"][0]["policy_id"] != key:
        return dict(retrieval="mismatch")
    item = result["items"][0]
    if not qwen:
        ids = youth.lease_evidence(item["evidence"], query, kind, "")
        if ids is not None:
            item = {**item, "selected": ids}
    return dict(retrieval="matched" if item["selected"] else "unconfirmed",
                as_of=result["as_of"], notice=result["notice"], detail=item)


def permanent(p):
    title = re.sub(r"\s+", "", p["title"])
    return source(p["id"]) == "lh" and "영구임대" in title and "행복주택" not in title


def general_eligibility(client, key):
    """영구임대 공고의 신청자격 도입부만 인용한다. 신청 순위는 판정하지 않는다."""
    pan = policy_evidence.pan_from_id(key)
    body = {"size": 20, "_source": {"excludes": ["embedding"]}, "query": {"bool": {
        "filter": [{"term": {"pan_id": pan}}],
        "must": [{"match": {"quote": "신청자격"}}],
        "should": [{"match_phrase": {"quote": s}} for s in ("무주택세대구성원", "입주자 모집공고일")],
    }}}
    rows = pdf_retriever.hits(client, body, pan, None)
    pattern = re.compile(
        r"^[ \t]*(?:\d+\s*[.．)]|■)?[ \t]*신청\s*자격[ \t]*\r?\n"
        r"(?P<quote>[ \t]*(?:입주자\s*)?모집\s*공고일[^\r\n]*(?:\r?\n(?![ \t]*[■□※●▪])[^\r\n]*){0,6}?)"
        r"(?=\r?\n[ \t]*[■□※●▪])", re.M)
    for row in rows:
        if row["pan_id"] != pan:
            return dict(retrieval="mismatch")
        match = pattern.search(row["quote"])
        if not match or "무주택" not in re.sub(r"\s+", "", match["quote"]):
            continue
        start, end = match.span("quote")
        return dict(retrieval="general", general_source={
            "pan_id": pan, "file_name": row["file_name"], "page": row["page"],
            "start": row["start"] + start, "end": row["start"] + end, "quote": match["quote"],
        })
    return dict(retrieval="unconfirmed")


def priority(entry):
    """개인 조건으로 뽑은 후보 안에서 확인할 순서를 정한다. 동순위는 기존 순서 유지."""
    detail = entry.get("detail", {})
    if detail.get("status") == "기재된 신청 기간 종료":
        return 5, "기재된 신청 기간 종료"
    if entry.get("general_source"):
        return 2, "영구임대 공통 근거만 확인 · 신청 순위 별도 확인"
    if entry["source"] == "lh":
        states = {a["answer"]["retrieval"] for a in entry.get("answers", [])}
        if "matched" in states:
            return 0, "신청 계층 근거 확인"
        if "partial" in states:
            return 1, "신청 계층 근거 일부 확인"
    elif entry["retrieval"] == "matched":
        if detail.get("status") == "기재된 신청 기간 내":
            return 0, "정책 원문과 기재된 기간 확인"
        return 1, "정책 원문 확인 · 신청 일정 확인 필요"
    return 3, "근거 추가 확인 필요"


def unified(result, facts, *, client=None, sample=False, qwen=False, kind="benefit", lease_type=None,
            rank=False, deadline=None):
    """추천 목록에 출처별 조회 결과를 연결한다. 원본 추천과 순서를 유지한다."""
    if kind not in QUESTIONS or (qwen and client is None):
        raise ValueError("조회 유형과 검색 모드를 확인하세요.")
    plan = profile_router.run_plan(result, facts, sample=sample)
    rows = policy_evidence.policies(result)
    items = [dict(policy=p, source=source(p["id"]), retrieval="plan") for p in rows]
    has_groups = any(source(p["id"]) == "lh" and not permanent(p) for p in rows)
    groups = plan["candidates"] if has_groups else []
    data = dict(status=result["status"], sample=sample, mode="search" if client is not None else "plan",
                items=items, groups=groups, questions=plan["questions"] if has_groups else [],
                missing_fields=result.get("missing_fields", []), youth_type=kind)
    if "basis" in result:
        data["basis"] = result["basis"]
    for entry in items:
        if deadline is not None and time.monotonic() >= deadline:
            raise TimeoutError("정책 근거 조회 시간 초과")
        if entry["source"] == "unknown":
            entry["retrieval"] = "bad_id"
            continue
        if permanent(entry["policy"]):
            entry["route"] = "permanent"
            if client is not None:
                try:
                    entry.update(general_eligibility(client, entry["policy"]["id"]))
                except ERRORS as exc:
                    entry.update(retrieval="error", error=type(exc).__name__)
            continue
        if client is None:
            continue
        p = entry["policy"]
        key = p["id"]
        if entry["source"] == "youth":
            try:
                entry.update(youth_details(client, key, kind, lease_type, qwen))
            except ERRORS as exc:
                entry.update(retrieval="error", error=type(exc).__name__)
            continue
        single = {**result, "data": {**result["data"], "policies": [p]}}
        entry["answers"] = []
        for group in groups:
            try:
                answers = profile_router.route(single, facts, group["group"], sample=sample,
                                               client=client, qwen=qwen)
                if len(answers) != 1 or answers[0]["id"] != key:
                    answer = dict(retrieval="mismatch")
                else:
                    answer = answers[0]
                    if answer.get("pan_id") and answer["pan_id"] != policy_evidence.pan_from_id(key):
                        answer = dict(retrieval="mismatch")
            except ERRORS as exc:
                answer = dict(retrieval="error", error=type(exc).__name__)
            entry["answers"].append({**group, "answer": answer})
        states = {a["answer"]["retrieval"] for a in entry["answers"]}
        entry["retrieval"] = "mixed" if len(states) > 1 else next(iter(states), "needs_input")
    if rank and client is not None:
        for n, item in enumerate(items, 1):
            item["original_rank"] = n
            item["rank_reason"] = priority(item)[1]
        items.sort(key=lambda row: priority(row)[0])
        data["ranked"] = True
    return data


def display(data):
    print("연습용" if data["sample"] else "저장 조건", "· 신청 가능 여부는 공식 자료에서 확인하세요.")
    info = data.get("basis", {})
    if info.get("region"):
        lease = {"MONTHLY": "월세", "JEONSE": "전세"}.get(info["lease"], "계약 유형 미확인")
        print("선택 매물 기준 ·", info["region"], "·", lease)
        if info.get("source_kind") == "RENTAL_TRANSACTION":
            print("과거 실거래 사례입니다. 현재 계약 가능 여부와 금액은 확인이 필요합니다.")
        if info.get("source_kind") == "SAMPLE":
            print("연습용 매물을 선택했습니다.")
    if info.get("unknown_codes"):
        print(f"온통청년 자료실 전체에서 지역 코드를 확인하지 못해 제외한 정책은 {info['unknown_codes']}건입니다. "
              "다른 시도의 정책도 포함될 수 있습니다.")
    if data["status"] == "needs_input":
        if "selected_property" in data["missing_fields"]:
            print("이사 여정에서 매물을 먼저 선택하세요.")
        elif "selected_property_region" in data["missing_fields"]:
            print("선택 매물의 주소에서 시도와 시군구를 확인하세요.")
        else:
            print("희망 지역을 먼저 선택하세요.")
    elif not data["items"]:
        print("추천 후보가 없습니다.")
    if data["mode"] == "plan":
        print("후보 분류만 실행했습니다. 근거 조회는 --search를 사용하세요.")
    if data.get("ranked"):
        print("조회한 후보 안에서 원문 근거와 접수 기간에 따라 확인 순서를 정했습니다.")
        print("주민등록지, 근무지 등 실제 신청 요건을 확인하세요.")
    for n, row in enumerate(data["items"], 1):
        p = row["policy"]
        label = {"lh": "LH", "youth": "온통청년", "unknown": "출처 미확인"}[row["source"]]
        print(f"\n[{n} · {label}] {p['title']} · {p['id']}")
        if "rank_reason" in row:
            print(f"기존 {row['original_rank']}위 · {row['rank_reason']}")
        for check in p["checks"]:
            print("-", check)
        if row.get("route") == "permanent":
            print("영구임대 · 공통 신청자격과 순위별 요건을 확인하세요.")
            if s := row.get("general_source"):
                print(f"  [{s['page']}쪽 · 신청자격 일부]", s["quote"])
            elif row["retrieval"] != "plan":
                print(policy_evidence.MESSAGES[row["retrieval"]])
        elif row["source"] == "lh":
            if not data["groups"]:
                print("신청 계층 미확인 · --ask로 조건을 추가하세요.")
            for group in row.get("answers", data["groups"]):
                answer = group.get("answer", {})
                state = answer.get("retrieval", "plan")
                print(group["label"], "·", policy_evidence.MESSAGES.get(state, group["reason"]))
                for s in answer.get("sources", []) + answer.get("exemptions", []):
                    print(f"  [{s['page']}쪽]", " / ".join(m["label"] for m in s["matches"]), s["quote"])
                for tip in answer.get("tips", []):
                    print(f"  Qwen 초안 [{tip['page']}쪽]", tip["sentence"])
                if answer.get("missing") and state == "partial":
                    print("  미확인", ", ".join(answer["missing"]))
        elif "detail" in row:
            d = row["detail"]
            print(row["as_of"], "기준 ·", d["status"], d["period"] or "")
            if d["generation"] == "direct_quote":
                print("검색된 지원 내용 1줄 · 원문 직접 표시")
            if d["guide"]:
                print("Qwen 초안 ·", d["guide"], "· 근거", *d["guide_ids"])
            if d["fallback_reason"]:
                print(d["fallback_reason"])
            for i in d["selected"]:
                line = d["evidence"][i - 1]
                print(f"[근거 {i} · {line['label']}]", line["quote"])
            for warning in d["warnings"]:
                print("확인 필요 ·", warning)
            print(d["source_url"])
            continue
        elif row["retrieval"] != "plan":
            print(row.get("notice") or {"bad_id": "정책 ID 형식 미확인", "mismatch": "정책 번호 불일치"}.get(
                row["retrieval"], "근거 조회 실패 · 연결과 색인을 확인하세요."))
        for ref in p["evidence"]:
            print(ref["url"])
    if data["questions"]:
        print("\nLH 추가 질문은 --ask로 답할 수 있습니다.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--sample", action="store_true")
    mode.add_argument("--saved", action="store_true")
    parser.add_argument("--home", action="store_true", help="저장된 이사 여정에서 선택 매물의 주소와 금액 사용")
    parser.add_argument("--limit", type=int, choices=range(1, 21), default=5)
    parser.add_argument("--ask", action="store_true", help="LH 계층 추가 질문")
    parser.add_argument("--search", action="store_true", help="Elasticsearch와 임베딩 사용")
    parser.add_argument("--rank", action="store_true", help="조회한 후보 안에서 원문 근거와 기간을 반영해 재정렬")
    parser.add_argument("--qwen", action="store_true", help="근거 검색 후 모델 안내 추가")
    parser.add_argument("--youth-type", choices=QUESTIONS, default="benefit", help="온통청년 조회 유형")
    parser.add_argument("--json", action="store_true")
    parser.add_argument("--spring-origin", default=os.getenv("MARU_SPRING_ORIGIN", "http://127.0.0.1:8080"))
    args = parser.parse_args()
    if args.home and not args.saved:
        parser.error("--home은 --saved와 함께 사용하세요.")
    if (args.qwen or args.rank) and not args.search:
        parser.error("--qwen과 --rank는 --search와 함께 사용하세요.")
    try:
        result, user = sample(args.limit) if args.sample else asyncio.run(saved(args))
        facts = profile_router.Facts(age=user.age_years)
        sources = {"permanent" if permanent(p) else source(p["id"]) for p in policy_evidence.policies(result)}
        if args.ask and "lh" in sources:
            facts = profile_router.ask(facts)
        run = args.search and (bool({"youth", "permanent"} & sources)
                               or ("lh" in sources and profile_router.classify(facts)))
        with (create_client(getpass("Elasticsearch 비밀번호 입력: ")) if run else nullcontext()) as client:
            data = unified(result, facts, client=client, sample=args.sample, qwen=args.qwen and bool(run),
                           kind=args.youth_type, lease_type=user.lease_type, rank=args.rank)
    except (CoordinationError, httpx.HTTPError, ValueError, OSError, EOFError) as exc:
        parser.error(f"{type(exc).__name__} · 입력과 서버 연결을 확인하세요.")
    if args.json:
        print(json.dumps(data, ensure_ascii=False, indent=2))
    else:
        display(data)


if __name__ == "__main__":
    main()
