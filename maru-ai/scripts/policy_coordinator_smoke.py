"""프론트 없이 임시 총괄 서버에서 정책 추천 경로 두 개를 HTTP로 검사한다."""

import sys
import tempfile
import threading
from http.server import ThreadingHTTPServer
from pathlib import Path
from uuid import uuid4

import httpx

import supervisor_server_smoke as smoke


BASE = "/internal/ai/v1"
LIBRARY = "/api/housing-policies/library"
SEOUL = "youth-20261021005400214208"
BUPYEONG = "youth-20260406005400212413"
LH = "lh-2015122300021142-10-테스트 행복주택"


class PolicySpring(smoke.FakeSpring):
    """사용자와 자료실 응답만 대체한다. 시군구 코드는 저장소의 통합본을 사용한다."""

    def do_GET(self):
        if self.path == LIBRARY:
            if self.headers.get("Authorization"):
                return self.send_json(403, {})
            row = dict(source="youth", region="서울", status="상시", updatedAt="2025-10-10",
                       originalUrl="https://www.youthcenter.go.kr/")
            return self.send_json(200, {"items": [
                dict(row, id=SEOUL, title="테스트 서울 월세 지원"),
                # 요약의 지역이 잘못돼도 원본 시군구 코드가 다른 정책은 제외해야 한다.
                dict(row, id=BUPYEONG, title="테스트 타지역 월세 지원"),
                dict(row, id=LH, title="테스트 행복주택", source="lh", originalUrl="https://apply.lh.or.kr/"),
            ]})
        if self.headers.get("Authorization") != smoke.USER_TOKEN:
            return self.send_json(401, {})
        if self.path == "/api/my/state/conditions":
            return self.send_json(200, {"dealType": "전세"})
        if self.path == "/api/my/state/journey":
            home = dict(id="h1", title="테스트 주거지", address="서울 종로구 청운동 123",
                        lease="월세", deposit=1000, rent=50, sourceKind="RENTAL_TRANSACTION")
            return self.send_json(200, {
                "area": {"city": "서울", "name": "종로구"},
                "regions": {"서울 종로구": {"selectedId": "h1", "homes": [home]}},
            })
        return super().do_GET()


def check(ok, name):
    if not ok:
        raise AssertionError(name)
    print("PASS", name)


def verify(api):
    selected = BASE + "/policies/selected-home"
    saved = api.post(selected, json={"selected_id": "h1"})
    saved.raise_for_status()
    home = saved.json()["selected_property"]
    check(home["region"] == "서울 종로구" and home["lease_type"] == "MONTHLY"
          and home["deposit_won"] == 10_000_000 and home["monthly_rent_won"] == 500_000,
          "선택 매물 서울 종로구 · 월세 · 금액 단위 변환")
    policies = saved.json()["policies"]
    ids = {p["id"] for p in policies}
    check(SEOUL in ids and BUPYEONG not in ids, "희망 전세보다 실제 월세 우선 · 타지역 정책 제외")
    check(LH in ids, "LH와 온통청년 후보 함께 반환")
    check(all(p["evidence"] and p["checks"] and p["eligibility"] == "needs_check"
              and p["monthly_support_won"] is None for p in policies), "출처와 확인 항목 반환 · 자격 및 지원액 미확정")

    created = api.post(BASE + "/conversations", json={})
    created.raise_for_status()
    session = created.json()
    chat = api.post(f"{BASE}/conversations/{session['conversation_id']}/turns", json={
        "request_id": str(uuid4()), "expected_revision": session["revision"], "message": "이 집 정책 분석",
    })
    chat.raise_for_status()
    reply = chat.json()
    check(reply["intent"] == "policy" and reply["status"] == "ok", "총괄 대화에서 정책 요청 처리")
    check(reply["data"]["policies"] == policies, "대화와 선택 매물 API의 정책 목록 및 근거 일치")
    changed = api.post(selected, json={"selected_id": "old-home"})
    check(changed.status_code == 409 and changed.json().get("error_code") == "SELECTED_HOME_CHANGED",
          "저장된 선택과 다른 매물 요청 거부")


def main():
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    headers = {"Authorization": "Bearer " + smoke.SERVICE_TOKEN, "X-Authenticated-User": "tester",
               "X-User-Authorization": smoke.USER_TOKEN}
    with ThreadingHTTPServer(("127.0.0.1", 0), PolicySpring) as spring:
        thread = threading.Thread(target=spring.serve_forever, daemon=True)
        thread.start()
        try:
            with tempfile.TemporaryDirectory(prefix="maru-policy-smoke-") as folder:
                (Path(folder) / "sitecustomize.py").write_text(smoke.NETWORK_GUARD, encoding="utf-8")
                env = smoke.child_environment(spring.server_port, folder)
                env.update(MARU_POLICY_ENABLED="1", MARU_POLICY_MODE="unified")
                server, port = smoke.start_server(env)
                try:
                    print(f"임시 총괄 서버 127.0.0.1:{port} · unified · 테스트용 Spring 및 SQLite")
                    with httpx.Client(base_url=f"http://127.0.0.1:{port}", headers=headers,
                                      trust_env=False, timeout=20) as api:
                        verify(api)
                finally:
                    smoke.stop_server(server)
        finally:
            spring.shutdown()
            thread.join(timeout=5)
    print("총괄 ↔ 정책 에이전트 연동 확인 완료 · 임시 서버 종료")


if __name__ == "__main__":
    main()
