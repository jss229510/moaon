"""실제 SSH, GPU, 종료 신호 없이 공용 API의 자동 실행 경계를 확인한다."""
import asyncio
import io
import json
import sys
from threading import Lock
from unittest.mock import AsyncMock, Mock, mock_open

import pytest
from fastapi.testclient import TestClient

from ocr_agent import api_server, lease_control
from ocr_agent.inference import InferenceError, LeaseInferenceClient
from ocr_agent.risk_analyzer import LEASE_PATH
from ocr_agent.tests.test_inference import HEADERS, TOKEN, answer, converted, upload


@pytest.fixture
def locks(monkeypatch):
    fcntl = Mock(LOCK_EX=1, LOCK_NB=2, LOCK_SH=4)
    monkeypatch.setitem(sys.modules, "fcntl", fcntl)
    return fcntl


def test_only_auto_may_start_and_duplicate_launch_is_blocked(monkeypatch, locks):
    ready = Mock(return_value=False)
    spawn = Mock()
    monkeypatch.setattr(lease_control, "ready", ready)
    monkeypatch.setattr(lease_control, "subprocess", Mock(Popen=spawn))
    monkeypatch.setattr(lease_control, "os", Mock(environ={}))
    monkeypatch.setattr(lease_control, "open", mock_open(), raising=False)
    monkeypatch.setattr(lease_control, "Path", Mock(return_value=Mock(exists=lambda: False)))
    assert lease_control.state("Status") == "STOPPED"
    assert lease_control.state("Connect") == "STOPPED"
    locks.flock.side_effect = BlockingIOError
    assert lease_control.state("Auto") == "STARTING"
    spawn.assert_not_called()
    locks.flock.side_effect = None
    assert lease_control.state("Auto") == "LAUNCHED"
    assert spawn.call_args.kwargs["env"]["MOAON_LEASE_MANAGED"] == "1"
    assert spawn.call_args.kwargs["pass_fds"]
    ready.return_value = True
    assert lease_control.state("Auto") == "READY"
    assert spawn.call_count == 1
    ready.return_value = False
    assert lease_control.state("Start") == "STOPPED"
    assert spawn.call_count == 1


def test_wait_never_relaunches_or_assumes_unknown_is_stopped(monkeypatch):
    state = Mock(side_effect=["STARTING", "STARTING", "READY", "LAUNCHED", "STOPPED"])
    monkeypatch.setattr(lease_control, "state", state)
    monkeypatch.setattr(lease_control, "time", Mock(monotonic=lambda: 0))
    lease_control.wait_ready()
    with pytest.raises(RuntimeError):
        lease_control.wait_ready()
    assert [c.args[0] for c in state.call_args_list] == ["Auto", "Status", "Status", "Auto", "Status"]


@pytest.mark.parametrize("action,enabled,exit_code", [
    ("Auto", False, "On-demand mode disabled"),
    ("Warmup", False, "On-demand mode disabled"),
    ("Start", True, "Expected one lease_api_v2 deployment and a known operation"),
    ("Connect", True, "Expected one lease_api_v2 deployment and a known operation"),
])
def test_disallowed_operations_cannot_launch(monkeypatch, locks, action, enabled, exit_code):
    path = Mock()
    path.home.return_value.glob.return_value = ["deployment"]
    path.side_effect = lambda name: Mock(is_file=lambda: enabled or name != "allow-on-demand")
    launch = Mock()
    monkeypatch.setattr(lease_control, "Path", path)
    monkeypatch.setattr(lease_control, "os", Mock())
    monkeypatch.setattr(sys, "argv", ["lease_control.py", action])
    monkeypatch.setattr(lease_control, "wait_ready", launch)
    with pytest.raises(SystemExit) as caught:
        lease_control.main()
    assert caught.value.code == exit_code
    launch.assert_not_called()
    locks.flock.assert_not_called()


@pytest.mark.parametrize("managed", [False, True])
def test_watchdog_is_only_scheduled_for_automatic_launch(monkeypatch, managed):
    watch = AsyncMock()
    monkeypatch.setattr(api_server._IdleShutdown, "watch", watch)
    monkeypatch.setattr(api_server, "os", Mock(name="os", environ={"MOAON_LEASE_MANAGED": str(int(managed))}))
    api_server.os.name = "posix"
    monkeypatch.setattr(api_server, "signal", Mock())
    predict = Mock()
    monkeypatch.setattr("ocr_agent.qwen_runtime.load_predictor", Mock(return_value=predict))
    app = api_server.create_app(token=TOKEN)
    with TestClient(app) as api:
        app.state.idle.last_finished = -1
        assert api.post(lease_control.WARMUP).status_code == 401
        assert app.state.idle.last_finished == -1
        response = api.post(lease_control.WARMUP, headers=HEADERS)
        assert response.status_code == (204 if managed else 409)
        assert (app.state.idle.last_finished > -1) == managed
        predict.assert_not_called()
        app.state.idle.draining = True
        assert api.post(lease_control.WARMUP, headers=HEADERS).status_code == 409
    assert watch.await_count == int(managed)


def test_idle_shutdown_only_after_30_minutes_without_work(monkeypatch, locks):
    now = Mock(return_value=0)
    stop = Mock()
    monkeypatch.setattr(api_server, "time", Mock(monotonic=now))
    monkeypatch.setattr(api_server, "signal", Mock(raise_signal=stop))
    monkeypatch.setattr(api_server, "os", Mock(O_CREAT=1, O_WRONLY=2))
    idle, busy = api_server._IdleShutdown(), Lock()
    now.return_value = 1799
    idle.check(busy)
    now.return_value = 1800
    with busy:
        idle.check(busy)
    idle.pending = 1
    idle.check(busy)
    locks.flock.assert_not_called()
    idle.pending = 0
    locks.flock.side_effect = BlockingIOError  # 다른 팀원의 특약 묶음이 대기 중
    idle.check(busy)
    assert not idle.draining
    stop.assert_not_called()
    locks.flock.side_effect = None
    idle.check(busy)
    idle.check(busy)
    stop.assert_called_once_with(api_server.signal.SIGTERM)
    assert idle.draining


def test_auth_probes_do_not_extend_lifetime_and_draining_rejects(monkeypatch, converted):
    predict = Mock(return_value=answer())
    app = api_server.create_app(token=TOKEN, predict=predict)
    monkeypatch.setattr(api_server, "time", Mock(monotonic=Mock(side_effect=[0, 40])))
    with TestClient(app) as api:
        idle = app.state.idle
        assert api.post(LEASE_PATH, json={}).status_code == 401
        assert api.post(LEASE_PATH, json={}, headers=HEADERS).status_code == 422
        assert idle.last_finished == 0
        data = converted.model_inputs()[0]
        assert api.post(LEASE_PATH, json=data, headers=HEADERS).status_code == 200
        assert idle.last_finished == 40 and idle.pending == 0
        idle.draining = True
        assert api.post(LEASE_PATH, json=data, headers=HEADERS).status_code == 503
        assert predict.call_count == 1


@pytest.fixture
def ssh(monkeypatch):
    monkeypatch.delenv("MOAON_LEASE_ON_DEMAND", raising=False)
    monkeypatch.delenv("MOAON_LEASE_API_TOKEN", raising=False)
    monkeypatch.delenv("MOAON_LEASE_API_ORIGIN", raising=False)
    proc = Mock(wait=AsyncMock(return_value=0))
    proc.stdin.drain = AsyncMock()
    proc.stdout.readline = AsyncMock()
    launch = AsyncMock(return_value=proc)
    monkeypatch.setattr(asyncio, "create_subprocess_exec", launch)
    return proc, launch


def test_one_ssh_session_and_authenticated_relay_per_document(ssh, converted, monkeypatch):
    proc, launch = ssh
    output = io.BytesIO()
    token = "t" * 64
    monkeypatch.setattr(lease_control, "Path", Mock(return_value=Mock(read_text=lambda **kw: token)))
    request = Mock(side_effect=[(422, b""), (200, answer().encode()), (200, answer().encode())])
    monkeypatch.setattr(lease_control, "request", request)
    payload = b"".join(json.dumps(d).encode() + b"\n" for d in converted.model_inputs())
    lease_control.relay(io.BytesIO(payload), output)
    assert token.encode() not in output.getvalue()
    proc.stdout.readline.side_effect = output.getvalue().splitlines(keepends=True)
    results = asyncio.run(LeaseInferenceClient.from_env().analyze(converted))
    assert len(results) == 2
    assert launch.await_count == 1 and "H200_Server" in launch.call_args.args
    assert all("보일러" not in arg for arg in launch.call_args.args)
    assert [json.loads(c.args[0]) for c in proc.stdin.write.call_args_list] == converted.model_inputs()
    proc.stdin.close.assert_called_once()


def test_old_tunnel_settings_do_not_change_client_or_start_empty_requests(ssh, monkeypatch, converted):
    proc, launch = ssh
    monkeypatch.setenv("MOAON_LEASE_ON_DEMAND", "0")
    monkeypatch.setenv("MOAON_LEASE_API_ORIGIN", "http://127.0.0.1:19123")
    monkeypatch.setenv("MOAON_LEASE_API_TOKEN", TOKEN)
    client = LeaseInferenceClient.from_env()
    assert asyncio.run(client.analyze(Mock(groups=[]))) == []
    launch.assert_not_awaited()
    proc.stdout.readline.return_value = b""
    with pytest.raises(InferenceError, match="MODEL_UNAVAILABLE"):
        asyncio.run(client.analyze(converted))
    launch.assert_awaited_once()
    proc.stdin.write.assert_not_called()


@pytest.mark.parametrize("responses,code,writes", [
    ([b""], "MODEL_UNAVAILABLE", 0),
    ([asyncio.TimeoutError()], "MODEL_TIMEOUT", 0),
    ([b"READY\n", b"503 \n"], "MODEL_UNAVAILABLE", 1),
    ([b"READY\n", b"200 invalid\n"], "INVALID_MODEL_OUTPUT", 1),
    ([b"READY\n", b"200 " + answer().encode() + b"\n", b""], "MODEL_UNAVAILABLE", 2),
])
def test_failure_never_replays_an_analysis(ssh, converted, responses, code, writes):
    proc, launch = ssh
    proc.stdout.readline.side_effect = responses
    with pytest.raises(InferenceError, match=code):
        asyncio.run(LeaseInferenceClient.from_env().analyze(converted))
    assert launch.await_count == 1 and proc.stdin.write.call_count == writes
    proc.stdin.close.assert_called_once()
