# 외부 연결이나 DB 생성 없이 배포 환경 변수의 형식만 확인한다.
"""Offline configuration checks for operators; never contact or initialize services."""

import json
import os
import ipaddress
import re
from collections.abc import Mapping
from pathlib import Path
from urllib.parse import urlsplit

import httpx

from app.orchestration.gateway import origin


def _valid_hostname(hostname: str) -> bool:
    try:
        ipaddress.ip_address(hostname)
        return True
    except ValueError:
        pass
    try:
        name = hostname.encode("idna").decode("ascii").removesuffix(".")
    except UnicodeError:
        return False
    # 빈 호스트나 DNS 길이 제한을 넘는 주소는 유효하지 않다.
    if not name or len(name) > 253:
        return False
    return all(len(label) <= 63 and re.fullmatch(r"[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?", label)
               for label in name.split("."))


def _valid_windows_path(path: Path) -> bool:
    # 네트워크 경로를 오프라인 로컬 저장소로 오인하지 않도록 거부한다.
    if path.anchor.startswith("\\\\"):
        return False
    reserved = r"(?:CON|PRN|AUX|NUL|CONIN\$|CONOUT\$|COM[1-9¹²³]|LPT[1-9¹²³])"
    for part in path.parts[1:]:
        # Windows에서 특수 문자·예약 이름·마지막 공백이나 점이 있는 경로를 거부한다.
        if (part.endswith((" ", ".")) or any(ord(char) < 32 or char in '<>:"/\\|?*' for char in part)
                or re.fullmatch(reserved, part.split(".", 1)[0].rstrip(" "), re.IGNORECASE)):
            return False
    return True


def check_configuration(environ: Mapping[str, str]) -> dict:
    """Check local configuration only; values and paths are never returned."""
    token = environ.get("MARU_SERVICE_TOKEN", "")
    spring = environ.get("MARU_SPRING_ORIGIN", "")
    db_path = environ.get("MARU_STATE_DB", "")
    token_valid = len(token) >= 32 and all(33 <= ord(char) <= 126 for char in token)
    checks = {"service_token": "ok" if token_valid else "invalid"}

    try:
        # 주소에 공백이나 제어 문자가 섞이면 설정 오류로 처리한다.
        if any(char.isspace() or ord(char) < 32 or ord(char) == 127 for char in spring):
            raise ValueError("Invalid origin")
        origin(spring)
        parsed = urlsplit(spring)
        # 잘못된 호스트 주소는 서비스 연결 가능 여부를 확인하기 전에 걸러낸다.
        if not parsed.hostname or not _valid_hostname(parsed.hostname):
            raise ValueError("Invalid hostname")
        httpx.URL(spring)
        port = parsed.port
        # 사용할 수 없는 포트 번호는 유효한 설정으로 표시하지 않는다.
        if port is not None and port < 1:
            raise ValueError("Invalid port")
        checks["spring_origin"] = "ok"
    except (ValueError, TypeError, httpx.InvalidURL):
        checks["spring_origin"] = "invalid"

    try:
        path = Path(db_path)
        # 비어 있거나 절대 경로가 아니거나 Windows에서 잘못된 경로는 거부한다.
        if (not db_path or "\x00" in db_path or not path.is_absolute() or not path.name
                or (os.name == "nt" and not _valid_windows_path(path))):
            checks["state_path"] = "invalid"
        else:
            checks["state_path"] = "ok"
    except (OSError, ValueError):
        checks["state_path"] = "invalid"

    return {
        "status": "ok" if all(value == "ok" for value in checks.values()) else "invalid",
        "scope": "offline_configuration_only",
        "checks": checks,
        "state_path_access": "not_checked",
    }


def main() -> int:
    result = check_configuration(os.environ)
    print(json.dumps(result, ensure_ascii=True, sort_keys=True))
    return 0 if result["status"] == "ok" else 1


# 모듈을 직접 실행할 때만 명령행 점검을 시작한다.
if __name__ == "__main__":
    raise SystemExit(main())
