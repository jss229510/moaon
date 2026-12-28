"""마루 동네찾기의 선호 해석, 순위 계산, 후속질문, 설명 흐름을 제어한다."""
import re
from collections.abc import Awaitable, Callable
from copy import deepcopy
from typing import TypedDict

from langgraph.checkpoint.memory import InMemorySaver
from langgraph.graph import END, START, StateGraph
from langgraph.types import interrupt

from journey_agent.followup_questions import WalkingQuestionOption, choose_walking_followup
from journey_agent.preference_agent import interpret_preferences
from journey_agent.ranking_explanation import RankingFacts, explain_ranking
from journey_agent.walking_sensitivity import SpringRankingSnapshot


class RankingState(TypedDict, total=False):
    message: str
    request: dict
    options: list[dict]
    handled_criteria: list[str]
    suggestion: dict
    ranking: dict
    followup: dict | None
    recalculate: bool
    explanation: str


def build_ranking_graph(
    recommend: Callable[[dict], Awaitable[dict]],
    *,
    api_key: str,
    model: str = "gpt-4.1-mini",
    transport=None,
    checkpointer=None,
):
    """동네찾기 그래프를 구성한다. 호출자는 Spring의 FINAL 추천을 실행하는 함수를 전달한다."""
    async def interpret(state: RankingState):
        request = deepcopy(state["request"])
        if request.get("stage") != "FINAL":
            raise ValueError("Spring 추천 요청의 단계는 FINAL이어야 합니다.")
        minutes = request.get("maxWalkMinutes") or {}
        request["maxWalkMinutes"] = minutes
        if not state.get("message"):
            return {"request": request}
        supported = {"PARK", "CONVENIENCE_STORE", "GYM", "PC_BANG"}
        suggestion = await interpret_preferences(
            state["message"], api_key=api_key, model=model, transport=transport,
            current_walk_minutes={key: value for key, value in minutes.items() if key in supported},
        )
        preferences = list(dict.fromkeys(request.get("preferences") or []))
        order = list(request.get("preferenceOrder") or [])
        contexts = request.get("preferenceContexts") or {}
        handled = set(state.get("handled_criteria", []))
        for card in suggestion.cards:
            if card.action == "REMOVE":
                preferences = [key for key in preferences if key != card.id]
                order = [key for key in order if key != card.id]
                minutes.pop(card.id, None)
                contexts.pop(card.id, None)
                continue
            if card.id not in preferences:
                preferences.append(card.id)
            if card.minutes is not None:
                minutes[card.id] = card.minutes
                handled.add(card.id)
        first = [card.id for card in suggestion.cards if card.action == "SELECT" and card.firstPriority]
        if len(first) == 1:
            order = [first[0], *(key for key in order if key != first[0])][:3]
        request.update(preferences=preferences, preferenceOrder=order, maxWalkMinutes=minutes,
                       preferenceContexts=contexts)
        return {"request": request, "suggestion": suggestion.model_dump(), "handled_criteria": sorted(handled)}

    async def rank(state: RankingState):
        response = await recommend(deepcopy(state["request"]))
        SpringRankingSnapshot.model_validate(response)
        return {"ranking": response}

    async def check_followup(state: RankingState):
        question = await choose_walking_followup(
            state["request"], state["ranking"],
            [WalkingQuestionOption(**option) for option in state.get("options", [])],
            state.get("handled_criteria", []), recommend,
        )
        return {"followup": None if question is None else {
            "criterion": question.criterion, "question": question.question,
            "choices": list(question.choices), "default_minutes": question.comparison.previous_minutes,
        }}

    def ask(state: RankingState):
        question = state["followup"]
        answer = interrupt(question)
        if answer == "skip":
            answer = None
        if answer is not None and (type(answer) is not int or answer not in question["choices"]):
            raise ValueError("제시된 도보시간을 선택하거나 'skip'을 보내 주세요.")
        request = deepcopy(state["request"])
        if answer is not None:
            request["maxWalkMinutes"][question["criterion"]] = answer
        return {
            "request": request,
            "handled_criteria": sorted({*state.get("handled_criteria", []), question["criterion"]}),
            "followup": None,
            "recalculate": answer is not None and answer != question["default_minutes"],
        }

    async def explain(state: RankingState):
        facts = _ranking_facts(state["ranking"])
        if facts is None:
            return {"explanation": "확정된 동네 순위가 없어 1위 이유를 설명할 수 없어요."}
        return {"explanation": await explain_ranking(
            facts, api_key=api_key, model=model, transport=transport,
        )}

    builder = StateGraph(RankingState)
    builder.add_node("interpret", interpret)
    builder.add_node("rank", rank)
    builder.add_node("check_followup", check_followup)
    builder.add_node("ask", ask)
    builder.add_node("rank_after_answer", rank)
    builder.add_node("explain", explain)
    builder.add_edge(START, "interpret")
    builder.add_edge("interpret", "rank")
    builder.add_edge("rank", "check_followup")
    builder.add_conditional_edges(
        "check_followup", lambda state: "ask" if state["followup"] else "explain",
        {"ask": "ask", "explain": "explain"},
    )
    builder.add_conditional_edges(
        "ask", lambda state: "rank_after_answer" if state["recalculate"] else "explain",
        {"rank_after_answer": "rank_after_answer", "explain": "explain"},
    )
    builder.add_edge("rank_after_answer", "explain")
    builder.add_edge("explain", END)
    return builder.compile(checkpointer=InMemorySaver() if checkpointer is None else checkpointer)


def _ranking_facts(response: dict) -> RankingFacts | None:
    snapshot = SpringRankingSnapshot.model_validate(response)
    leaders = sorted((item for item in snapshot.candidates if item.rank == 1), key=lambda item: item.regionCode)
    if not leaders:
        return None
    leader = leaders[0]
    second = leaders[1] if len(leaders) > 1 else next(
        (item for item in snapshot.candidates if item.rank == 2), None,
    )
    rows = {item["regionCode"]: item for item in response["candidates"]}
    leader_reasons = rows[leader.regionCode].get("scoreReasons") or []
    second_reasons = {} if second is None else {
        item["criterion"]: item["score"] for item in rows[second.regionCode].get("scoreReasons") or []
    }
    labels = {
        "PARK": "공원·산책로", "CONVENIENCE_STORE": "편의점", "GYM": "헬스장", "PC_BANG": "PC방",
        "STATION_ACCESS": "지하철역", "BUS_STOP": "버스정류장", "HOUSEHOLD_GOODS_STORE": "생활용품점",
        "GROCERY_STORE": "마트", "LAUNDROMAT": "빨래방", "PHARMACY": "약국", "CLINIC": "병원·의원",
        "LIBRARY": "도서관", "CULTURAL_FACILITY": "문화시설", "GREEN_SURROUNDINGS": "주변 녹지",
        "AWAY_FROM_MAJOR_ROADS": "주요 도로와 거리", "CAFE": "카페", "RESTAURANT": "음식점",
    }
    criteria = []
    for reason in leader_reasons:
        key = reason["criterion"]
        if key not in labels:
            continue
        target = re.match(r"도보 (\d{1,3})분 이내", reason.get("explanation") or "")
        criteria.append({
            "id": key, "label": labels[key], "primary_score": reason["score"],
            "comparison_score": second_reasons.get(key), "applied_weight": reason["appliedWeight"],
            "walk_target_minutes": int(target[1]) if target else None,
        })
    return RankingFacts.model_validate({
        "primary": {"name": leader.name, "score": leader.totalScore},
        "comparison": {"name": second.name, "score": second.totalScore} if second else None,
        "joint_first": len(leaders) > 1, "criteria": criteria,
    })
