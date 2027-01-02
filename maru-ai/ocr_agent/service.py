"""백엔드 판독 결과를 참조해 허용된 서류의 상세 분석을 요청한다."""
from datetime import date

from app.orchestration.agents import AgentRegistry
from app.orchestration.errors import CoordinationError
from app.orchestration.models import Agent, AgentCall, AgentReply, Property

from .converter import LeaseConversion, convert_document, convert_lease
from .inference import InferenceError, LeaseInferenceClient
from .lease_prompt import LEASE_RULES, RULES
from .property_input import NAMES, BuildingDetail, PropertyConversion, RegistryDetail
from .models import Document, RiskFinding, RiskResult


async def analyze_confirmed_document(
    upload: dict, *, document: Document, as_of: date, client: LeaseInferenceClient
) -> RiskResult:
    converted = convert_document(upload, document=document, as_of=as_of)
    return await analyze_converted_document(converted, client=client)


def _observed(obs):
    label = f"{obs.page}쪽 {obs.line}줄"
    d = obs.detail
    if isinstance(d, RegistryDetail):
        section = "갑구" if d.section == "A" else "을구"
        amount = f" 채권최고액 {d.maximumWon:,}원" if d.maximumWon else ""
        target = f" {d.targetRank}번 말소 후보" if d.targetRank else ""
        return f"{label} {section} {d.rank}번 {obs.text}({d.date}){amount}{target}"
    if isinstance(d, BuildingDetail):
        if d.event == "MAIN_USE":
            return f"{label} 주용도 {obs.text}"
        return f"{label} {obs.text}" + (f"({d.date})" if d.date else " 표시")
    return f"{label} ‘{obs.text}’"


async def analyze_converted_document(
    converted: LeaseConversion | PropertyConversion, *, client: LeaseInferenceClient
) -> RiskResult:
    if isinstance(converted, LeaseConversion):
        return await analyze_converted_lease(converted, client=client)
    name = NAMES[converted.document_type]
    checks = [f"{o.page}쪽 {o.line}줄의 {o.text} 항목은 원문에서 직접 확인해 주세요." for o in converted.manual]
    if not converted.groups:
        return RiskResult(summary=f"{name}에서 자동 분석할 근거를 찾지 못했어요.",
                              checks=checks + ["원본의 해당 항목과 판독 상태를 확인해 주세요."])
    if len(converted.groups) + len(checks) > 20:
        raise InferenceError("TOO_MANY_EVIDENCE_GROUPS")
    findings = await client.analyze(converted)
    warnings = []
    observed = []
    details = []
    for group, finding in zip(converted.groups, findings, strict=True):
        rule = RULES[converted.document_type][finding.rule_id]
        location = group[int(finding.subject_ref[1:]) - 1]
        label = f"{location.page}쪽 {location.line}줄 · {rule['topic']}"
        observed.extend(_observed(o) for o in group if o.detail or o == location)
        if finding.level in {"CAUTION", "HIGH_RISK"}:
            level = "높은 위험 신호" if finding.level == "HIGH_RISK" else "주의 신호"
            warnings.append(f"{label} · {level}")
        # 허용 문구만 남은 OCR 결과로 현재 권리, 위반 여부, 호실 일치를 확정할 수 없다.
        facts = rule["facts_to_check"]
        missing = [facts[i - 1] for i in finding.missing_facts] or facts
        details.append(RiskFinding(ruleId=finding.rule_id, topic=rule["topic"], level=finding.level,
                                   page=location.page, line=location.line, observed=location.text, missing=missing))
        status = "판단 보류" if finding.level == "UNKNOWN" else "추가 확인"
        checks.append(f"{label} · {status} ({', '.join(missing)})")
    deferred = sum(f.level == "UNKNOWN" for f in findings)
    if deferred == len(findings):
        headline = f"{name}의 {deferred}개 항목 모두 추가 확인이 필요해요."
    else:
        headline = f"{name}에서 주의 신호 {len(warnings)}건, 판단 보류 {deferred}건을 찾았어요."
    summary = f"{headline} 현재 상태는 별도 확인이 필요해요.\n판독 근거"
    for fact in observed:
        if len(summary) + len(fact) > 1460:
            summary += "\n일부 근거는 생략했어요."
            break
        summary += "\n· " + fact
    return RiskResult(
        summary=summary,
        warnings=warnings, checks=checks, findings=details,
    )


async def analyze_confirmed_lease(
    upload: dict, *, document: Document, as_of: date, client: LeaseInferenceClient
) -> RiskResult:
    """Spring에서 소유권 확인 후 조회한 계약서 한 건을 마루 응답으로 변환한다."""
    converted = convert_lease(upload, document=document, as_of=as_of)
    return await analyze_converted_lease(converted, client=client)


async def analyze_converted_lease(converted: LeaseConversion, *, client: LeaseInferenceClient) -> RiskResult:
    """즉시 호출과 백그라운드 작업에서 동일한 결과 형식을 사용한다."""
    findings = await client.analyze(converted)
    partial = bool(converted.included or converted.excluded)
    warnings, checks, details = [], [], []
    for index, (finding, spans) in enumerate(zip(findings, converted.spans, strict=True), 1):
        if finding.rule_id in converted.excluded or (converted.included and finding.rule_id not in converted.included):
            continue
        rule = LEASE_RULES[finding.rule_id]
        title = f"특약 묶음 {index} · {rule['topic']}"
        start, end = spans[int(finding.subject_ref[1:]) - 1]
        suggestion = None
        if finding.level in ("HIGH_RISK", "CAUTION"):
            points = ", ".join(rule["facts_to_check"])
            suggestion = f"{rule['topic']} 조항에 {points} 항목을 구체적으로 명시해 주세요."
        details.append(RiskFinding(ruleId=finding.rule_id, topic=rule["topic"], level=finding.level,
                                   start=start, end=end, suggestion=suggestion,
                                   missing=[rule["facts_to_check"][i - 1] for i in finding.missing_facts]))
        if finding.level == "UNKNOWN":
            missing = ", ".join(rule["facts_to_check"][i - 1] for i in finding.missing_facts)
            checks.append(f"{title} 판단 보류 — {missing} 확인 필요")
        elif finding.level in ("HIGH_RISK", "CAUTION"):
            level = "높은 위험" if finding.level == "HIGH_RISK" else "주의"
            warnings.append(f"{title} · {level}")
    if not details:
        if partial:
            return RiskResult(partial=True, summary="요청한 범위에서 확인할 수 있는 특약 분석 결과가 없어요.",
                              checks=["해당 조항과 예외 조건을 원문에서 확인해 주세요."])
        return RiskResult(summary="분석할 특약이 없어요.", checks=["계약서의 특약란이 빠지지 않았는지 확인해 주세요."])
    return RiskResult(
        partial=partial, findings=details,
        summary=("요청한 범위에서 " if partial else "")
                + f"특약 {len(details)}개 묶음에서 주의 또는 높은 위험 {len(warnings)}건, 판단 보류 {len(checks)}건을 찾았어요.",
        warnings=warnings, checks=checks,
    )


def document_inputs(documents: list[Document], document_id: str | None, selected: Property | None):
    """Spring이 소유권을 확인한 목록에서만 선택하고, OCR만 할 때는 매물 정보를 넘기지 않는다."""
    document = next((item for item in documents if item.id == document_id), None)
    if document_id and document is None:
        raise CoordinationError("DOCUMENT_NOT_FOUND", 404)
    if document and not document.can_analyze():
        return document, None, []
    missing = ["selected_property"] if selected is None else []
    if selected is not None and selected.source_kind in ("SAMPLE", "RENTAL_TRANSACTION"):
        missing.append("selected_property_verified")
    if document is None:
        missing.append("document_id")
    return document, selected, missing


async def analyze_document(agents: AgentRegistry, call: AgentCall) -> AgentReply:
    """분석 대상과 판독 결과 참조가 확인된 요청만 분석 어댑터에 넘긴다."""
    if call.agent != Agent.DOCUMENT or not call.document or not call.document.can_analyze():
        raise CoordinationError("DOCUMENT_NOT_FOUND", 404)
    if not call.ocr_artifact_id:
        raise CoordinationError("AGENT_SCHEMA_INVALID", 502)
    return await agents.execute(call)
