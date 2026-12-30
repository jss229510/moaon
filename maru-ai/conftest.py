"""Windows에서 서로 다른 실행 계정이 pytest 임시 폴더를 공유하지 않도록 한다."""

import os
import tempfile
from pathlib import Path

import pytest


@pytest.hookimpl(tryfirst=True)
def pytest_configure(config):
    if os.name != "nt" or config.option.basetemp is not None or os.getenv("PYTEST_DEBUG_TEMPROOT"):
        return

    # pytest는 basetemp를 비우므로 이번 실행 전용 폴더의 새 하위 경로만 지정한다.
    session_dir = tempfile.TemporaryDirectory(prefix="maru-pytest-")
    config.add_cleanup(session_dir.cleanup)
    config.option.basetemp = str(Path(session_dir.name) / "run")
