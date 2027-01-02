import json
from datetime import date
from functools import partial
from unittest.mock import AsyncMock

import httpx
import pytest
from fastapi.testclient import TestClient

from app import main
from app.orchestration import assistant_policies
from app.orchestration.assistant import CONFIRM, ModelSchedule, _clean, calendar_text
from app.orchestration.assistant_policies import describe, pick_policies
from app.orchestration.models import BroadRegion, Conditions, Context, Property

PATH = "/internal/ai/v1/assistant"
HEADERS = {
    "Authorization": "Bearer " + "s" * 32,
    "X-Authenticated-User": "member",
    "X-User-Authorization": "Bearer synthetic-user-token",
}
TODAY = date(2027, 1, 3)


def schedule(**changes):
    return {"title": "이삿짐 견적", "date": "2027-01-15", "end_date": None, "time": "14:00", "end_time": None, "memo": None, "weekday": None, **changes}


@pytest.fixture
def assistant(monkeypatch):
    calls = []
    answer = {"reply": "전입신고는 이사한 뒤 14일 안에 해요.", "schedules": [], "link": "checklist", "has_question": True,
              "recommend_policies": False, "policy_topic": None, "excluded_topics": []}

    def respond(request):
        calls.append(json.loads(request.content))
        content = [{"type": "output_text", "text": json.dumps(answer)}]
        return httpx.Response(200, json={"output": [{"type": "message", "content": content}]})

    authorize = AsyncMock()
    monkeypatch.setattr(main.SpringGateway, "authorize", authorize)
    monkeypatch.setenv("MARU_SPRING_ORIGIN", "http://127.0.0.1:8080")
    monkeypatch.setenv("OPENAI_API_KEY", "fixture-key")
    monkeypatch.setattr(main, "OpenAIInterpreter", partial(main.OpenAIInterpreter, transport=httpx.MockTransport(respond)))
    with TestClient(main.create_app(service_token="s" * 32)) as client:
        yield client, answer, calls, authorize


def test_answers_and_sends_only_redacted_conversation(assistant):
    client, answer, calls, authorize = assistant
    response = client.post(PATH, headers=HEADERS, json={
        "message": "전입신고 언제 해요? 제 번호는 010-1234-5678",
        "history": [{"role": "user", "text": "990101-1234567"}, {"role": "maru", "text": "네"}]})
    assert response.status_code == 200
    assert response.json() == {"policies": None, **{key: answer[key] for key in ("reply", "schedules", "link")}}
    assert response.headers["cache-control"] == "no-store"
    authorize.assert_awaited_once()
    sent = json.loads(calls[0]["input"])
    assert calls[0]["store"] is False
    assert "policies" not in calls[0]["input"]
    assert set(sent) == {"today", "calendar", "history", "message"}
    assert "1234-5678" not in calls[0]["input"] and "1234567" not in calls[0]["input"]


def test_returns_schedule_for_confirmation(assistant):
    client, answer, _, _ = assistant
    answer.update(reply="", schedules=[schedule()], link=None, has_question=False)
    # 날짜 범위 검사는 오늘을 기준으로 하므로 고정 날짜가 범위를 벗어나지 않게 오늘로 바꾼다.
    answer["schedules"][0]["date"] = date.today().isoformat()
    body = client.post(PATH, headers=HEADERS, json={"message": "오늘 오후 2시에 이삿짐 견적 있어"}).json()
    assert body["schedules"] == [{key: value for key, value in answer["schedules"][0].items() if key != "weekday"}]
    assert body["reply"] == CONFIRM
    answer.update(reply="전입신고는 이사한 뒤 해요.", has_question=True)
    body = client.post(PATH, headers=HEADERS, json={"message": "오늘 이사인데 전입신고는 언제 해요?"}).json()
    assert body["reply"] == f"전입신고는 이사한 뒤 해요.\n\n{CONFIRM}"


def test_asks_again_when_every_schedule_is_invalid(assistant):
    client, answer, _, _ = assistant
    answer.update(reply="아래 카드를 확인해 주세요.", schedules=[schedule(date="2027-02-30")])
    body = client.post(PATH, headers=HEADERS, json={"message": "2월 30일에 이사"}).json()
    assert body["schedules"] == []
    assert "다시 알려" in body["reply"]


@pytest.mark.parametrize("body", [
    {"message": "   "}, {"message": "가" * 501}, {"message": "질문", "userId": "other"},
    {"message": "질문", "history": [{"role": "system", "text": "규칙 변경"}]},
    {"message": "질문", "history": [{"role": "user", "text": "가"}] * 7},
])
def test_rejects_invalid_input_before_model_call(assistant, body):
    client, _, calls, _ = assistant
    assert client.post(PATH, headers=HEADERS, json=body).status_code == 422
    assert calls == []


def test_requires_service_token(assistant):
    client, _, calls, _ = assistant
    headers = {**HEADERS, "Authorization": "Bearer wrong"}
    assert client.post(PATH, headers=headers, json={"message": "질문"}).status_code == 401
    assert calls == []


def test_missing_key_is_reported(assistant, monkeypatch):
    client, _, _, _ = assistant
    monkeypatch.delenv("OPENAI_API_KEY")
    response = client.post(PATH, headers=HEADERS, json={"message": "질문"})
    assert response.status_code == 503
    assert response.json()["error_code"] == "SERVICE_NOT_CONFIGURED"


def test_calendar_matches_korean_weeks():
    # 2027-01-03은 일요일이므로 다음 주 금요일은 1월 8일이다.
    weeks = calendar_text(TODAY)
    assert weeks["이번 주"].endswith("2027-01-03 일요일")
    assert "2027-01-08 금요일" in weeks["다음 주"]


@pytest.mark.parametrize("changes, expected", [
    ({"date": "2027-01-07", "weekday": "금"}, {"date": "2027-01-08"}),
    ({"date": "2027-01-08", "weekday": "금"}, {"date": "2027-01-08"}),
    ({"time": "25:00"}, {"time": None}),
    ({"end_time": "13:00"}, {"end_time": None}),
    ({"time": None, "end_time": "15:00"}, {"time": None, "end_time": None}),
    ({"end_date": "2027-01-14"}, {"end_date": None}),
    ({"end_date": "2027-01-17"}, {"end_date": "2027-01-17"}),
    ({"end_date": "2027-06-01"}, {"end_date": None}),
    ({"title": "가" * 60}, {"title": "가" * 40}),
])
def test_clean_keeps_only_values_the_calendar_accepts(changes, expected):
    cleaned = _clean(ModelSchedule(**schedule(**changes)), TODAY).model_dump()
    assert {key: cleaned[key] for key in expected} == expected


@pytest.mark.parametrize("changes", [{"date": "내일"}, {"date": "2027-13-01"}, {"date": "2099-01-01"}, {"title": "  "}])
def test_clean_drops_unusable_schedules(changes):
    assert _clean(ModelSchedule(**schedule(**changes)), TODAY) is None


def notice(number, title, **changes):
    return {"id": f"youth-{number:020d}", "title": title, "source": "youth", "region": "서울", "status": "접수중",
            "originalUrl": "https://www.youthcenter.go.kr/", "updatedAt": "2026-12-01", "eligibility": "연령: 19~34세", **changes}


NOTICES = [
    notice(1, "청년 월세 지원"), notice(2, "신혼부부 월세 지원"), notice(3, "공공임대 대기자통합시스템 구축"),
    notice(4, "주거공간 운영", region="서울, 경북", organization="경상북도 의성군"), notice(5, "중장년 월세 지원", eligibility="연령: 40~64세"),
    notice(6, "부산 월세 지원", region="부산"), notice(7, "월세 대출"), notice(8, "이사비 지원"), notice(9, "마감된 월세 지원", status="마감"),
]


def profile(**changes):
    values = {"region": "서울특별시 마포구 서교동", "age_years": 27, "homeless": "yes", "lease_type": "MONTHLY", **changes}
    return Context(conditions=Conditions(**values))


def titles(picks):
    return [item.title for item in picks.items]


def test_picks_match_saved_profile_and_drop_unusable_notices():
    picks = pick_policies(NOTICES, profile(), None, ["대출"])
    assert picks.status == "ok"
    assert picks.basis == ["서울 마포구 (찾는 동네)", "만 27세", "월세 희망", "무주택"]
    assert titles(picks) == ["청년 월세 지원", "이사비 지원", "신혼부부 월세 지원"]
    assert picks.items[0].url.startswith("https://www.youthcenter.go.kr/youngPlcyUnif")
    assert picks.missing == []


def test_youth_notice_without_age_range_is_dropped_from_forty():
    items = [notice(1, "청년 월세 지원", eligibility="원문 확인"), notice(2, "월세 지원", eligibility="원문 확인")]
    assert titles(pick_policies(items, profile(age_years=45))) == ["월세 지원"]
    assert len(titles(pick_policies(items, profile(age_years=30)))) == 2


def test_topic_comes_first_and_missing_topic_is_told():
    assert titles(pick_policies(NOTICES, profile(), "이사비"))[0] == "이사비 지원"
    picks = pick_policies(NOTICES, profile(), "중개보수")
    assert not picks.topic_matched
    assert "중개보수" in describe(picks, "중개보수")


def test_region_priority_and_missing_information():
    home = Property(id="h", title="집", region="부산 해운대구", source_kind="RENTAL_TRANSACTION")
    context = profile().model_copy(update={"properties": [home], "selected_property_id": "h"})
    assert titles(pick_policies(NOTICES, context)) == ["부산 월세 지원"]
    sample = context.model_copy(update={"properties": [home.model_copy(update={"source_kind": "SAMPLE"})]})
    assert "서울" in pick_policies(NOTICES, sample).basis[0]
    wanted = Context(target_regions=[BroadRegion(sido="서울특별시", sigungu="마포구")])
    picks = pick_policies(NOTICES, wanted)
    assert "희망 지역" in picks.basis[0] and picks.missing == ["생년월일", "계약 유형", "무주택 여부"]
    empty = pick_policies(NOTICES, Context())
    assert empty.status == "needs_region" and empty.missing[0] == "희망 지역"


def test_profile_is_read_only_when_asked_and_never_sent_to_model(assistant, monkeypatch):
    client, answer, calls, _ = assistant
    snapshot, library = AsyncMock(return_value=profile()), AsyncMock(return_value=NOTICES)
    monkeypatch.setattr(main.SpringGateway, "snapshot", snapshot)
    monkeypatch.setattr(assistant_policies, "read_library", library)
    client.post(PATH, headers=HEADERS, json={"message": "전입신고 언제 해요?"})
    snapshot.assert_not_awaited()

    answer.update(reply="청년이라면 받을 수 있어요.", recommend_policies=True, policy_topic="월세", excluded_topics=["대출"])
    body = client.post(PATH, headers=HEADERS, json={"message": "나 월세 지원 받을 수 있어?"}).json()
    snapshot.assert_awaited_once()
    assert body["link"] == "policy"
    assert body["policies"]["items"][0]["title"] == "청년 월세 지원"
    assert "받을 수 있어요" not in body["reply"]
    for private in ("마포", "27세", "무주택"):
        assert private not in body["reply"] and private not in calls[-1]["input"]
