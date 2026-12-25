"""Run a real coordinator against fake Spring and a disposable SQLite database.

Run from maru-ai with its existing interpreter:
    python scripts/supervisor_server_smoke.py

Only loopback sockets are allowed in the coordinator subprocess. No agent,
real database, OpenAI credential, or external service is used.
"""
import json
import os
import queue
import re
import subprocess
import sys
import tempfile
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from uuid import uuid4

import httpx


ROOT = Path(__file__).resolve().parents[1]
SERVICE_TOKEN = "local-smoke-" + "x" * 32
USER_TOKEN = "Bearer fake-user-token"
DATA = {
    "/api/users/me": {"userId": "tester"},
    "/api/my/state/conditions": {"dealType": "월세", "depositBudget": 1000, "rentBudget": 50},
    "/api/my/state/journey": {
        "area": {"city": "부산", "name": "수영구"},
        "regions": {"부산 수영구": {"selectedId": "home-1", "homes": [
            {"id": "home-1", "title": "가짜 원룸", "deposit": 1000, "rent": 50},
        ]}},
    },
    "/api/my/contract-files": [],
}
RECOMMEND = {"stage": "COMMUTE", "candidates": [{
    "regionCode": "2650010100", "name": "가짜 동네", "latitude": 35.15, "longitude": 129.11,
    "status": "MATCHED", "commute": {"minutes": 25, "lookupStatus": "AVAILABLE", "source": "DEMO"},
}]}

# Applied only to the test subprocess via PYTHONPATH, before app imports.
NETWORK_GUARD = '''\
import socket
_connect = socket.socket.connect
_connect_ex = socket.socket.connect_ex
_sendto = socket.socket.sendto
_resolve = socket.getaddrinfo
def _permitted(address):
    return isinstance(address, tuple) and address[0] == "127.0.0.1"
def _guarded_connect(self, address):
    if not _permitted(address):
        raise OSError("Smoke test blocks non-loopback network access")
    return _connect(self, address)
def _guarded_connect_ex(self, address):
    if not _permitted(address):
        raise OSError("Smoke test blocks non-loopback network access")
    return _connect_ex(self, address)
def _guarded_resolve(host, *args, **kwargs):
    if host not in ("127.0.0.1", None):
        raise OSError("Smoke test blocks external DNS")
    return _resolve(host, *args, **kwargs)
def _guarded_sendto(self, data, *args):
    if not args or not _permitted(args[-1]):
        raise OSError("Smoke test blocks non-loopback network access")
    return _sendto(self, data, *args)
socket.socket.connect = _guarded_connect
socket.socket.connect_ex = _guarded_connect_ex
socket.socket.sendto = _guarded_sendto
socket.getaddrinfo = _guarded_resolve
with socket.socket() as _probe:
    try:
        _probe.connect(("203.0.113.1", 443))
        raise RuntimeError("Smoke network guard failed")
    except OSError as _error:
        if "Smoke test blocks" not in str(_error):
            raise
print("MARU_SMOKE_NETWORK_GUARD_ACTIVE", flush=True)
'''


class FakeSpring(BaseHTTPRequestHandler):
    calls = []

    def send_json(self, status, body):
        raw = json.dumps(body, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def do_GET(self):
        self.calls.append(("GET", self.path, None))
        if self.headers.get("Authorization") != USER_TOKEN:
            self.send_json(401, {"error": "unauthorized"})
        elif self.path not in DATA:
            self.send_json(404, {"error": "unknown path"})
        else:
            self.send_json(200, DATA[self.path])

    def do_POST(self):
        if self.path != "/api/recommendations/neighborhoods":
            self.send_json(404, {"error": "unknown path"})
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if not 0 < length <= 16384:
                raise ValueError("invalid length")
            body = json.loads(self.rfile.read(length))
        except (ValueError, json.JSONDecodeError):
            self.send_json(400, {"error": "invalid request"})
            return
        self.calls.append(("POST", self.path, body))
        self.send_json(200, RECOMMEND)

    def log_message(self, *args):
        pass


def child_environment(spring_port, directory):
    # Keep only OS startup variables; never inherit application credentials or URLs.
    names = ("SYSTEMROOT", "WINDIR", "PATH", "PATHEXT", "COMSPEC", "TEMP", "TMP", "USERPROFILE")
    env = {name: os.environ[name] for name in names if name in os.environ}
    env.update({
        "MARU_SERVICE_TOKEN": SERVICE_TOKEN,
        "MARU_STATE_DB": str(Path(directory) / "temporary-state.sqlite"),
        "MARU_SPRING_ORIGIN": f"http://127.0.0.1:{spring_port}",
        "PYTHONPATH": os.pathsep.join((directory, str(ROOT))),
        "PYTHONNOUSERSITE": "1", "PYTHONDONTWRITEBYTECODE": "1", "PYTHONUNBUFFERED": "1",
    })
    return env


def start_server(env):
    # Port 0 is bound by this very process, avoiding accidental use of an existing server.
    process = subprocess.Popen(
        [sys.executable, "-u", "-m", "uvicorn", "app.main:app", "--host", "127.0.0.1",
         "--port", "0", "--log-level", "info"],
        cwd=ROOT, env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
        text=True, encoding="utf-8", errors="replace", bufsize=1,
    )
    output = queue.Queue()
    threading.Thread(target=lambda: [output.put(line) for line in process.stdout], daemon=True).start()
    deadline = time.monotonic() + 20
    guard_active = False
    try:
        while time.monotonic() < deadline:
            try:
                line = output.get(timeout=0.2)
            except queue.Empty:
                if process.poll() is not None:
                    raise RuntimeError("Coordinator server exited during startup")
                continue
            guard_active |= "MARU_SMOKE_NETWORK_GUARD_ACTIVE" in line
            match = re.search(r"Uvicorn running on http://127\.0\.0\.1:(\d+)", line)
            if match:
                if not guard_active or process.poll() is not None:
                    raise RuntimeError("Test network guard or coordinator not active")
                return process, int(match.group(1))
        raise RuntimeError("Coordinator server startup timed out")
    except BaseException:
        stop_server(process)
        raise


def stop_server(process):
    if process.poll() is None:
        process.terminate()
        try:
            process.wait(timeout=5)
        except subprocess.TimeoutExpired:
            process.kill()
            process.wait(timeout=5)
    if process.stdout:
        process.stdout.close()


def run_checks(port, process):
    headers = {"Authorization": "Bearer " + SERVICE_TOKEN, "X-Authenticated-User": "tester",
               "X-User-Authorization": USER_TOKEN}
    results = []

    def require(name, condition):
        if not condition:
            raise AssertionError(name)
        results.append(name)
        print(f"PASS {name}", flush=True)

    with httpx.Client(base_url=f"http://127.0.0.1:{port}", timeout=30, trust_env=False) as api:
        health = api.get("/health")
        require("총괄 서버 실행", process.poll() is None and health.status_code == 200
                and health.json() == {"status": "ok"})
        denied = api.post("/internal/ai/v1/conversations", json={},
                          headers=headers | {"Authorization": "Bearer wrong"})
        require("잘못된 서버 토큰 거부", denied.status_code == 401
                and denied.json().get("error_code") == "SERVICE_AUTH_REQUIRED")
        no_user = api.post("/internal/ai/v1/conversations", json={},
                           headers=headers | {"X-User-Authorization": "Bearer wrong"})
        require("가짜 Spring 사용자 인증 거부", no_user.status_code == 403
                and no_user.json().get("error_code") == "USER_AUTH_REJECTED")
        created = api.post("/internal/ai/v1/conversations", json={}, headers=headers)
        require("대화 생성", created.status_code == 200 and created.json().get("revision") == 0
                and bool(created.json().get("conversation_id")))
        path = "/internal/ai/v1/conversations/" + created.json()["conversation_id"]
        revision = 0

        def say(message, **extra):
            nonlocal revision
            response = api.post(path + "/turns", headers=headers, json={
                "request_id": str(uuid4()), "expected_revision": revision, "message": message, **extra,
            })
            if response.status_code != 200:
                raise AssertionError(f"turn HTTP {response.status_code}: {message}")
            body = response.json()
            print(f"  {message}: intent={body.get('intent')} status={body.get('status')} "
                  f"error={body.get('error_code')} missing={body.get('missing_fields')}", flush=True)
            if body.get("revision") != revision + 1:
                raise AssertionError(f"revision: {message}")
            revision = body["revision"]
            return body

        greeting = say("안녕")
        require("인사와 revision", greeting["intent"] == "chat" and greeting["status"] == "ok")
        homes = say("매물 검색")
        # Coordinator reports caught execution errors with intent=unclear.
        require("미등록 매물 에이전트 안내", homes["intent"] == "unclear"
                and homes["status"] == "error" and homes["error_code"] == "AGENT_UNAVAILABLE")
        policy = say("정책 분석")
        require("매물 지역 미확인 시 정책 분석 보류", policy["intent"] == "policy"
                and policy["status"] == "waiting" and "selected_property_region" in policy["missing_fields"])
        proposed = say("월세 70만원")
        require("조건 변경 확인 요청", proposed["status"] == "needs_confirmation"
                and proposed["data"].get("proposed_conditions", {}).get("monthly_rent_won") == 700000)
        canceled = say("취소", condition_decision="cancel")
        require("조건 변경 취소", canceled["status"] == "ok")
        restored = api.get(path, headers=headers)
        require("취소 후 기존 조건 유지", restored.status_code == 200
                and restored.json()["conditions"].get("monthly_rent_won") == 500000)
        recommendation = say("동네 추천", transportMode="SUBWAY_ONLY", maxCommuteMinutes=40,
                             workplaceSelection={"workplaceName": "가짜 회사", "workplaceLatitude": 35.17,
                                                 "workplaceLongitude": 129.07})
        posts = [body for method, route, body in FakeSpring.calls
                 if method == "POST" and route == "/api/recommendations/neighborhoods"]
        commute = posts[-1].get("commute", {}) if posts else {}
        require("가짜 통근 후보 및 요청 값", recommendation["status"] == "ok"
                and recommendation["data"].get("stage") == "COMMUTE"
                and recommendation["data"]["candidates"][0]["regionCode"] == "2650010100"
                and len(posts) == 1 and commute.get("workplaceName") == "가짜 회사"
                and commute.get("workplaceLatitude") == 35.17 and commute.get("workplaceLongitude") == 129.07
                and commute.get("mode") == "SUBWAY_ONLY" and commute.get("maxCommuteMinutes") == 40)
        again = say("동네 추천", transportMode="SUBWAY_ONLY", maxCommuteMinutes=40,
                    workplaceSelection={"workplaceName": "새 가짜 회사", "workplaceLatitude": 35.19,
                                        "workplaceLongitude": 129.09})
        posts = [body for method, route, body in FakeSpring.calls
                 if method == "POST" and route == "/api/recommendations/neighborhoods"]
        new_commute = posts[-1].get("commute", {}) if posts else {}
        require("새 근무지 좌표 전달", again["status"] == "ok" and len(posts) == 2
                and new_commute.get("workplaceName") == "새 가짜 회사"
                and new_commute.get("workplaceLatitude") == 35.19
                and new_commute.get("workplaceLongitude") == 129.09)
    return results


def main():
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    FakeSpring.calls.clear()
    spring = ThreadingHTTPServer(("127.0.0.1", 0), FakeSpring)
    thread = threading.Thread(target=spring.serve_forever, daemon=True)
    thread.start()
    try:
        with tempfile.TemporaryDirectory(prefix="maru-local-server-smoke-") as directory:
            (Path(directory) / "sitecustomize.py").write_text(NETWORK_GUARD, encoding="utf-8")
            process, port = start_server(child_environment(spring.server_port, directory))
            try:
                checks = run_checks(port, process)
                print(f"완료: {len(checks)}개 검사 통과 (가짜 Spring, 임시 SQLite)")
            finally:
                stop_server(process)
    finally:
        spring.shutdown()
        spring.server_close()
        thread.join(timeout=5)


if __name__ == "__main__":
    main()
