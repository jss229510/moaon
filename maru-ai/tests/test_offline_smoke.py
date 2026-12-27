import asyncio
import json
import os
from pathlib import Path
import subprocess
import sys

import httpx

from app import offline_smoke


def test_synthetic_smoke_uses_only_temporary_state(tmp_path, monkeypatch):
    actual_state = tmp_path / "existing.sqlite"
    actual_state.write_bytes(b"existing data")
    monkeypatch.setenv("MARU_STATE_DB", str(actual_state))

    async def deny_http(*args, **kwargs):
        raise AssertionError("external HTTP attempted")

    monkeypatch.setattr(httpx.AsyncHTTPTransport, "handle_async_request", deny_http)
    result = asyncio.run(offline_smoke.run_smoke(scratch_root=tmp_path))
    assert result["status"] == "ok" and result["scope"] == "synthetic_local_only"
    assert set(result["checks"]) == {"health", "service_auth", "create", "owner_isolation",
                                     "turn", "restart_restore", "unregistered_agent",
                                     "first_stage_preparation", "first_stage_user_auth"}
    assert all(value == "ok" for value in result["checks"].values())
    assert actual_state.read_bytes() == b"existing data"
    assert sorted(path.name for path in tmp_path.iterdir()) == ["existing.sqlite"]
    output = json.dumps(result)
    assert str(tmp_path) not in output and "offline-token" not in output


def test_smoke_failure_returns_sanitized_nonzero(monkeypatch, capsys):
    async def broken():
        raise RuntimeError("private-details")

    monkeypatch.setattr(offline_smoke, "run_smoke", broken)
    assert offline_smoke.main() == 1
    output = capsys.readouterr().out
    assert "private-details" not in output
    assert json.loads(output)["status"] == "failed"


def test_module_command_ignores_existing_state_configuration(tmp_path):
    existing = tmp_path / "existing.sqlite"
    existing.write_bytes(b"existing data")
    env = {"MARU_STATE_DB": str(existing), "OPENAI_API_KEY": "private-fake-key",
           "TEMP": str(tmp_path), "TMP": str(tmp_path), "PYTHONDONTWRITEBYTECODE": "1"}
    if "SystemRoot" in os.environ:
        env["SystemRoot"] = os.environ["SystemRoot"]
    result = subprocess.run([sys.executable, "-m", "app.offline_smoke"],
                            cwd=Path(__file__).resolve().parents[1], env=env,
                            capture_output=True, text=True, timeout=20, check=False)
    assert result.returncode == 0 and json.loads(result.stdout)["scope"] == "synthetic_local_only"
    assert existing.read_bytes() == b"existing data"
    assert sorted(path.name for path in tmp_path.iterdir()) == ["existing.sqlite"]
    assert "private-fake-key" not in result.stdout + result.stderr
