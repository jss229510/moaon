"""H200 only. Shared by diagnostics, managed warmup and on-demand inference."""
import http.client
import os
import re
import signal
import socket
import subprocess
import sys
import time
from pathlib import Path

API = "/v1/lease/analyze"
WARMUP = "/v1/lease/warmup"
ACTIVITY = "api.activity.lock"


def request(body, token=None, path=API):
    with socket.socket(socket.AF_UNIX) as sock:
        sock.settimeout(90 if token else 5)
        sock.connect("api.sock")
        headers = (f"POST {path} HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n"
                   f"Content-Type: application/json\r\nContent-Length: {len(body)}\r\n")
        if token:
            headers += f"Authorization: Bearer {token}\r\n"
        sock.sendall(headers.encode("ascii") + b"\r\n" + body)
        with http.client.HTTPResponse(sock) as response:
            response.begin()
            if response.status != 200:
                return response.status, b""
            if (response.headers.get_content_type() != "application/json"
                    or response.headers.get("Content-Encoding", "identity") != "identity"):
                raise ValueError("Unexpected content")
            data = response.read(8193)
            if len(data) > 8192 or b"\n" in data:
                raise ValueError("Unexpected response")
            return 200, data


def ready():
    try:
        status, _ = request(b"")
    except (FileNotFoundError, ConnectionRefusedError):
        return False
    if status != 401 or not Path("api.token").is_file():
        raise RuntimeError("Unexpected lease API response or missing credential")
    return True


def state(action):
    import fcntl

    if ready():
        return "READY"
    gate = os.open(".", os.O_RDONLY)
    try:
        try:
            fcntl.flock(gate, fcntl.LOCK_EX | fcntl.LOCK_NB)
            if Path("api.lock").exists():
                with open("api.lock", "rb") as existing:
                    fcntl.flock(existing, fcntl.LOCK_SH | fcntl.LOCK_NB)
        except BlockingIOError:
            return "STARTING"
        if action != "Auto":
            return "STOPPED"
        env = {**os.environ, "MOAON_LEASE_MANAGED": "1"}
        with open("api.log", "ab") as log:
            subprocess.Popen(["bash", "launch.sh"], stdin=subprocess.DEVNULL, env=env,
                             stdout=log, stderr=log, start_new_session=True, pass_fds=(gate,))
        return "LAUNCHED"
    finally:
        os.close(gate)


def wait_ready():
    deadline = time.monotonic() + 240
    current = state("Auto")
    while current != "READY":
        if current == "STOPPED" or time.monotonic() >= deadline:
            raise RuntimeError("Startup failed")
        time.sleep(2)
        current = state("Status")


def authenticate():
    token = Path("api.token").read_text(encoding="ascii").strip()
    if not re.fullmatch(r"[a-zA-Z0-9_-]{64}", token) or request(b"{}", token)[0] != 422:
        raise RuntimeError("Authentication failed")
    return token


def relay(reader, writer):
    # Only confirmed, validated clause groups travel over the private SSH pipes.
    token = authenticate()
    writer.write(b"READY\n")
    writer.flush()
    for _ in range(20):
        line = reader.readline(32770)
        if not line:
            return
        if not line.endswith(b"\n") or len(line) > 32769:
            raise ValueError("Invalid input")
        status, data = request(line[:-1], token)
        writer.write(str(status).encode("ascii") + b" " + data + b"\n")
        writer.flush()
        if status != 200:
            return


def main():
    import fcntl

    roots = list(Path.home().glob("moaon-h200-*/moaon-h200-v1/lease_api_v2"))
    if len(roots) != 1 or len(sys.argv) != 2 or sys.argv[1] not in ("Auto", "Warmup", "Status"):
        sys.exit("Expected one lease_api_v2 deployment and a known operation")
    os.chdir(roots[0])
    os.umask(0o077)
    if not all(Path(p).is_file() for p in ("launch.sh", "serve.py")):
        sys.exit("Missing lease launcher")
    action = sys.argv[1]
    if action == "Status":
        print(state(action))
        return
    if not Path("allow-on-demand").is_file():
        sys.exit("On-demand mode disabled")
    # Do not keep an orphaned relay's reservation beyond the 300s job budget.
    signal.alarm(330)
    # If draining, wait for the old API to exit before checking the launch gate.
    with open(ACTIVITY, "a") as hold:
        fcntl.flock(hold, fcntl.LOCK_SH)
        wait_ready()
        if action == "Warmup":
            if request(b"", authenticate(), WARMUP)[0] != 204:
                raise RuntimeError("Managed warmup unavailable")
            print("READY")
        else:
            relay(sys.stdin.buffer, sys.stdout.buffer)


if __name__ == "__main__":
    try:
        main()
    except Exception:
        sys.exit("Lease service unavailable")
