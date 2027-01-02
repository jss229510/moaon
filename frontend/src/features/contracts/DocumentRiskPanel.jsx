import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { apiRequest } from "../../utils/apiClient";
import { filesPath, states } from "./documentReview";
import "./DocumentRiskPanel.css";

const targets = {
  registry: { title: "등기부등본", stage: 0, code: "REAL_ESTATE_REGISTER", item: "registry" },
  building: { title: "건축물대장", stage: 0, code: "BUILDING_REGISTER", item: "building" },
  lease: { title: "임대차계약서", stage: 1, code: "LEASE_CONTRACT", item: "2" },
};

function eligible(file, target) {
  const p = file.progress;
  return file.verification?.confirmed === true && p?.detailedAnalysisAllowed === true
    && p.ocrStatus === "COMPLETED" && p.classificationStatus === "COMPLETED"
    && p.documentTypeCode === target.code && p.itemId === target.item
    && p.stage === (target.stage === 1 ? "CONTRACT" : "PRE_CONTRACT");
}

function failure(status) {
  switch (status) {
    case 404: return "서류나 분석 작업을 찾을 수 없어요. 서류 연결과 작업 만료 여부를 확인해 주세요.";
    case 409: return "서류 연결이 바뀌었거나 다른 서류를 분석 중이에요. 연결 상태를 확인한 뒤 다시 시도해 주세요.";
    case 422: return "분석할 수 없는 값이 있어요. 저장한 서류의 인식 결과를 확인해 주세요.";
    case 401: case 403: return "로그인 상태를 확인해 주세요.";
    default: return "분석 서버에 연결하지 못했어요. 잠시 후 다시 시도해 주세요.";
  }
}

function RiskRun({ file, title, busy, scope, chat }) {
  const [ticket, setTicket] = useState(null);
  const [error, setError] = useState("");
  const [running, setRunning] = useState(false);
  const requestId = useRef(null);
  const active = useRef(null);
  useEffect(() => () => {
    active.current?.abort();
    active.current = null;
  }, []);

  const run = async () => {
    if (active.current || busy) return;
    const controller = new AbortController();
    active.current = controller;
    const signal = controller.signal;
    setRunning(true);
    setError("");
    const base = filesPath + "/" + encodeURIComponent(file.fileId) + "/risk-jobs/";
    try {
      requestId.current ??= crypto.randomUUID();
      let jobId = ticket?.status === "PROCESSING" ? ticket.job_id : null;
      const end = Date.now() + 325000;
      while (!signal.aborted) {
        const reply = await apiRequest(base + encodeURIComponent(jobId ?? requestId.current),
          { method: jobId ? "GET" : "POST", signal, ...(!jobId && scope && { body: scope }) });
        if (signal.aborted) return;
        if (reply.document_id !== file.fileId || !reply.job_id ||
            (jobId ? reply.job_id !== jobId : reply.request_id !== requestId.current) ||
            !["PROCESSING", "COMPLETED", "FAILED"].includes(reply.status) ||
            (reply.status === "COMPLETED" && !reply.result?.summary)) throw new Error();
        setTicket(reply);
        if (reply.status === "COMPLETED") chat?.show("risk");
        if (reply.status !== "PROCESSING") {
          requestId.current = null;
          break;
        }
        jobId = reply.job_id;
        if (Date.now() >= end) throw new Error();
        await new Promise(resolve => {
          const finish = () => { clearTimeout(timer); signal.removeEventListener("abort", finish); resolve(); };
          const timer = setTimeout(finish, 2500);
          signal.addEventListener("abort", finish, { once: true });
        });
      }
    } catch (e) {
      if (!signal.aborted) {
        if ([404, 409, 422].includes(e.status)) { setTicket(null); requestId.current = null; }
        setError(failure(e.status));
      }
    } finally {
      if (active.current === controller) {
        active.current = null;
        setRunning(false);
      }
    }
  };

  const result = ticket?.status === "COMPLETED" ? ticket.result : null;
  const report = result && <div className={chat ? "agent-reply contract-report risk-result" : "risk-result"}>
    {chat && <><h3>{title} 위험 분석 완료</h3><p>{file.originalName}</p></>}
    <strong>{result.summary}</strong>
    {[[result.warnings, "주의할 내용"], [result.checks, "직접 확인할 내용"]].map(([items, heading]) =>
      items?.length > 0 && <section key={heading}><h4>{heading}</h4>
        <ul>{items.map((text,i) => <li key={i}>{text}</li>)}</ul></section>)}
    <p>표시된 내용은 참고용이에요. 원본과 대조해 주세요. 이 결과는 서류함에 저장되지 않아요.</p>
  </div>;
  return <>
    <p>{title === "임대차계약서" ? "확인한 계약서 특약을" : "확인한 " + title + " 판독 근거를"} 학원 H200 서버의 자체 모델로 분석해요. 원본 파일은 보내지 않아요.</p>
    {!result && <button type="button" className="risk-run" onClick={run} disabled={busy || running}>
      {running ? "분석 중…" : ticket?.status === "PROCESSING" ? "진행 상태 다시 조회" :
        error || ticket?.status === "FAILED" ? "다시 시도" : "위험 분석 시작"}
    </button>}
    <div role="status">
      {running && <p>분석을 진행하고 있어요. 모델 준비를 포함해 최대 5분 정도 걸릴 수 있어요.</p>}
      {!running && !error && ticket?.status === "FAILED" && <p>{ticket.message}</p>}
      {result && (chat ? <>
        <button type="button" onClick={() => chat.show("risk")}>마루에서 위험 분석 결과 보기</button>
        {createPortal(report, chat.risk)}
      </> : report)}
    </div>
    {error && <p role="alert">{error}</p>}
  </>;
}

export default function DocumentRiskPanel({ stage, files, busy, requested, reviewRequest, onRegister, onView, chat }) {
  const [choice, setChoice] = useState("");
  const [selectedId, setSelectedId] = useState("");
  const options = Object.keys(targets).filter(k => targets[k].stage === stage);
  if (!options.length) return null;
  const kind = options.includes(choice) ? choice : options.includes(requested) ? requested : options[0];
  const target = targets[kind];
  const scope = kind === "lease" && reviewRequest?.text ? JSON.stringify({
    userRequest: reviewRequest.text, excludedTopics: reviewRequest.excluded_topics ?? [],
  }) : null;
  const candidates = files.filter(file => eligible(file, target));
  const selected = candidates.find(file => file.fileId === selectedId)
    ?? (!selectedId && candidates.length === 1 ? candidates[0] : null);
  return <section className="doc-card doc-risk" aria-label="저장 서류 위험 분석">
    <h2>저장 서류 위험 분석</h2>
    {options.length > 1 && <div className="risk-kinds">
      {options.map(k => <button type="button" key={k} aria-pressed={kind === k}
        onClick={() => { setChoice(k); setSelectedId(""); }}>{targets[k].title}</button>)}
    </div>}
    {candidates.length === 0 ? <>
      <p>분석 가능한 서류가 없어요. 서류를 등록하거나 저장한 파일의 분류와 체크리스트 연결을 확인해 주세요.</p>
      <button type="button" disabled={busy} onClick={() => onRegister(target.stage ? 2 : target.item)}>{target.title} 등록</button>
    </> : <>
      <div className="risk-select">
        <select aria-label="분석할 서류 선택" value={selected?.fileId ?? ""} onChange={e => setSelectedId(e.target.value)}>
          <option disabled value="">분석할 {target.title} 선택 ({candidates.length}건)</option>
          {candidates.map(file => <option key={file.fileId} value={file.fileId}>
            {file.originalName} · {file.createdAt?.slice(0, 10)} · {states[file.reviewStatus] ?? "검토 대기"}
          </option>)}
        </select>
        {selected && <button type="button" disabled={busy} onClick={() => onView(selected)}>열람본 보기</button>}
      </div>
      {selected && <RiskRun key={JSON.stringify([selected.fileId, scope])} scope={scope} file={selected} title={target.title} busy={busy} chat={chat} />}
    </>}
  </section>;
}
