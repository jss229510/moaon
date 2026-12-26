# 총괄 전반에서 재사용하는 입력 제약과 식별 정보 마스킹을 정의한다.
"""Shared validation primitives used by the coordinator and its domain modules."""
import re
from typing import Annotated

from pydantic import BaseModel, ConfigDict, StringConstraints

Text = Annotated[str, StringConstraints(min_length=1, max_length=128, strip_whitespace=True)]


# 메시지와 서류 결과에 포함된 민감한 식별 정보를 가린다.
def redact_identifiers(text):
    text = re.sub(r"(?<!\d)\d{6}[- ]?[1-8]\d{6}(?!\d)", "[주민등록번호 숨김]", text)
    return re.sub(r"(?<!\d)01[016789][- ]?\d{3,4}[- ]?\d{4}(?!\d)", "[전화번호 숨김]", text)


class Schema(BaseModel):
    model_config = ConfigDict(extra="forbid", validate_assignment=True)
