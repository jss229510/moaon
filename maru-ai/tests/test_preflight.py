import json
import os
from pathlib import Path
import subprocess
import sys

import pytest

from app import preflight


def valid_environment(tmp_path):
    return {
        "MARU_SERVICE_TOKEN": "private-test-token-" + "x" * 32,
        "MARU_SPRING_ORIGIN": "http://localhost:8080",
        "MARU_STATE_DB": str(tmp_path / "private-state.sqlite"),
    }


def watch_metadata(monkeypatch):
    calls = []

    def record(*args, **kwargs):
        calls.append(True)
        return False

    monkeypatch.setattr(Path, "is_dir", record)
    monkeypatch.setattr(Path, "exists", record)
    monkeypatch.setattr(preflight.os, "access", record)
    return calls


def test_offline_preflight_accepts_local_configuration_without_creating_db(tmp_path, monkeypatch):
    env = valid_environment(tmp_path)
    with monkeypatch.context() as scoped:
        scoped.setattr("socket.socket.connect", lambda *args: pytest.fail("network access attempted"))
        calls = watch_metadata(scoped)
        result = preflight.check_configuration(env)
    assert not calls
    assert result["status"] == "ok" and result["scope"] == "offline_configuration_only"
    assert all(value == "ok" for value in result["checks"].values())
    assert result["state_path_access"] == "not_checked"
    serialized = json.dumps(result)
    assert all(value not in serialized for value in env.values())


@pytest.mark.parametrize("key,value,check", [
    ("MARU_SERVICE_TOKEN", "short", "service_token"),
    ("MARU_SERVICE_TOKEN", "\n" * 32, "service_token"),
    ("MARU_SERVICE_TOKEN", " " * 32, "service_token"),
    ("MARU_SERVICE_TOKEN", "x" * 31 + "\x7f", "service_token"),
    ("MARU_SPRING_ORIGIN", "http://remote.example", "spring_origin"),
    ("MARU_SPRING_ORIGIN", "https://user:password@example.org", "spring_origin"),
    ("MARU_SPRING_ORIGIN", "https://example.org:99999", "spring_origin"),
    ("MARU_SPRING_ORIGIN", "https://example.org:abc", "spring_origin"),
    ("MARU_SPRING_ORIGIN", "https://bad host", "spring_origin"),
    ("MARU_SPRING_ORIGIN", "https://example\n.org", "spring_origin"),
    ("MARU_SPRING_ORIGIN", "https://-bad.example", "spring_origin"),
    ("MARU_SPRING_ORIGIN", "https://999.999.999.999", "spring_origin"),
    ("MARU_SPRING_ORIGIN", "https://\U0001f4a9.example", "spring_origin"),
    ("MARU_STATE_DB", "relative.sqlite", "state_path"),
    ("MARU_STATE_DB", "", "state_path"),
])
def test_preflight_rejects_missing_or_invalid_configuration(tmp_path, key, value, check):
    env = valid_environment(tmp_path)
    env[key] = value
    result = preflight.check_configuration(env)
    assert result["status"] == "invalid" and result["checks"][check] == "invalid"


def test_preflight_does_not_probe_path_existence(tmp_path, monkeypatch):
    env = valid_environment(tmp_path)
    env["MARU_STATE_DB"] = str(tmp_path / "missing" / "state.sqlite")
    with monkeypatch.context() as scoped:
        calls = watch_metadata(scoped)
        result = preflight.check_configuration(env)
    assert not calls
    assert result["checks"]["state_path"] == "ok" and result["state_path_access"] == "not_checked"


def test_preflight_rejects_nul_in_absolute_db_path(tmp_path):
    env = valid_environment(tmp_path)
    env["MARU_STATE_DB"] = str(tmp_path / "bad\x00.sqlite")
    assert preflight.check_configuration(env)["checks"]["state_path"] == "invalid"


@pytest.mark.skipif(os.name != "nt", reason="Windows filename rules")
@pytest.mark.parametrize("name", ["bad?.sqlite", "bad*.sqlite", "bad<.sqlite", "bad|.sqlite", "NUL.sqlite", "COM1.db", "state.sqlite.", "state.sqlite "])
def test_preflight_rejects_invalid_windows_filename(tmp_path, name):
    env = valid_environment(tmp_path)
    env["MARU_STATE_DB"] = str(tmp_path / name)
    assert preflight.check_configuration(env)["checks"]["state_path"] == "invalid"


@pytest.mark.parametrize("spring", ["http://localhost:8080", "http://127.0.0.1:8080", "http://[::1]:8080", "https://api.example.org", "https://부산.example"])
def test_preflight_accepts_well_formed_hosts(tmp_path, spring):
    env = valid_environment(tmp_path)
    env["MARU_SPRING_ORIGIN"] = spring
    assert preflight.check_configuration(env)["checks"]["spring_origin"] == "ok"


def test_preflight_does_not_open_existing_file(tmp_path, monkeypatch):
    env = valid_environment(tmp_path)
    path = tmp_path / "private-state.sqlite"
    path.write_bytes(b"existing")
    with monkeypatch.context() as scoped:
        calls = watch_metadata(scoped)
        result = preflight.check_configuration(env)
    assert not calls and result["checks"]["state_path"] == "ok"
    assert path.read_bytes() == b"existing"


@pytest.mark.skipif(os.name != "nt", reason="Windows UNC paths")
def test_unc_path_rejected_without_filesystem_or_network(tmp_path, monkeypatch):
    env = valid_environment(tmp_path)
    env["MARU_STATE_DB"] = r"\\review.invalid\share\state.sqlite"
    with monkeypatch.context() as scoped:
        calls = watch_metadata(scoped)
        result = preflight.check_configuration(env)
    assert not calls
    assert result["status"] == "invalid" and result["checks"]["state_path"] == "invalid"


@pytest.mark.skipif(os.name != "nt", reason="Windows drive paths")
def test_possible_mapped_drive_is_never_probed(tmp_path, monkeypatch):
    env = valid_environment(tmp_path)
    env["MARU_STATE_DB"] = r"Z:\review\state.sqlite"
    with monkeypatch.context() as scoped:
        calls = watch_metadata(scoped)
        result = preflight.check_configuration(env)
    assert not calls
    assert result["checks"]["state_path"] == "ok" and result["state_path_access"] == "not_checked"


def test_main_emits_only_status_and_returns_nonzero_for_invalid_settings(monkeypatch, capsys):
    monkeypatch.setattr(preflight.os, "environ", {"MARU_SERVICE_TOKEN": "secret"})
    assert preflight.main() == 1
    output = capsys.readouterr().out
    assert "secret" not in output
    assert json.loads(output)["status"] == "invalid"


def test_module_command_with_isolated_environment(tmp_path):
    env = valid_environment(tmp_path)
    if "SystemRoot" in os.environ:
        env["SystemRoot"] = os.environ["SystemRoot"]
    result = subprocess.run([sys.executable, "-m", "app.preflight"], cwd=Path(__file__).resolve().parents[1],
                            env=env, capture_output=True, text=True, timeout=10, check=False)
    assert result.returncode == 0 and json.loads(result.stdout)["status"] == "ok"
    assert not (tmp_path / "private-state.sqlite").exists()
    assert env["MARU_SERVICE_TOKEN"] not in result.stdout + result.stderr
