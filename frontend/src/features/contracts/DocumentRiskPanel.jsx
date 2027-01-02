import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { apiRequest } from "../../utils/apiClient";
import { filesPath, states, analysisTargets as targets, matchesTarget } from "./documentReview";
import { savedSummary } from "./savedLeaseAnalysis";
import { FiChevronDown, FiSearch } from "react-icons/fi";
import DocumentFileIcon from "../../components/DocumentFileIcon";
import { types } from "./ContractChatReport";
import "./DocumentRiskPanel.css";

function eligible(file, target) {
  return file.verification?.confirmed === true && matchesTarget(file, target);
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

function scopeFor(kind, request) {
  return kind === "lease" && request?.text ? JSON.stringify({
    userRequest: request.text, excludedTopics: request.excluded_topics ?? [],
  }) : null;
}

async function runJob(fileId, requestId, scope, signal, ticket, onTicket) {
  const base = filesPath + "/" + encodeURIComponent(fileId) + "/risk-jobs/";
  let jobId = ticket?.status === "PROCESSING" ? ticket.job_id : null;
  const end = Date.now() + 325000;
  while (!signal.aborted) {
    const reply = await apiRequest(base + encodeURIComponent(jobId ?? requestId),
      { method: jobId ? "GET" : "POST", signal, ...(!jobId && scope && { body: scope }) });
    if (signal.aborted) return;
    if (reply.document_id !== fileId || !reply.job_id ||
        (jobId ? reply.job_id !== jobId : reply.request_id !== requestId) ||
        !["PROCESSING", "COMPLETED", "FAILED"].includes(reply.status) ||
        (reply.status === "COMPLETED" && !reply.result?.summary)) throw new Error();
    onTicket(reply);
    if (reply.status !== "PROCESSING") return reply;
    jobId = reply.job_id;
    if (Date.now() >= end) throw new Error();
    await new Promise(resolve => {
      const finish = () => { clearTimeout(timer); signal.removeEventListener("abort", finish); resolve(); };
      const timer = setTimeout(finish, 2500);
      signal.addEventListener("abort", finish, { once: true });
    });
  }
}

function RiskReport({ result, chat, file, title }) {
  return <div className={chat ? "agent-reply contract-report risk-result" : "risk-result"}>
    <h3>{title} 위험 분석 완료</h3><p>{file.originalName}</p>
    <strong>{result.summary}</strong>
    {result.partial && <p>요청하신 조항만 검토한 결과입니다.</p>}
    {result.documentTypeCode === "LEASE_CONTRACT" && !result.partial && <dl className="risk-amounts">
      {[["보증금","deposit"],["월세","monthlyRent"],["관리비","maintenanceFee"],
        ["월세 + 관리비","monthlyTotal"],["계약 기간","period"]].map(([label,key]) =>
        Object.hasOwn(result,key) && !result.excludedFields?.includes(label) &&
        <div key={key}><dt>{label}</dt><dd>{result[key] ?? "미확인"}</dd></div>)}
    </dl>}
    {[[result.warnings, "주의할 내용"], [result.checks, "직접 확인할 내용"]].map(([items, heading]) =>
      items?.length > 0 && <section key={heading}><h4>{heading}</h4>
        <ul>{items.map((entry,i) => <li key={i}>{typeof entry === "string" ? entry : <>
          <b>{entry.message}</b>
          {entry.evidence && <blockquote>{entry.evidence}</blockquote>}
          {entry.suggestion && <p>수정 요청 예시 · {entry.suggestion}</p>}
        </>}</li>)}</ul></section>)}
    <p>서류함에 저장된 분석 결과예요. 원본과 대조해 주세요.</p>
  </div>;
}

export function useUploadAnalysis({ setFiles, chat, blocked, request }) {
  const [jobs, setJobs] = useState([]);
  const next = jobs.find(job => !job.finished);
  const shown = useRef(null);

  function enqueue(file, kind) {
    if (!kind) return;
    const job = {
      fileId: file.fileId, name: file.originalName, kind, requestId: crypto.randomUUID(),
      scope: scopeFor(kind, request), inChat: Boolean(chat),
      excluded: kind === "lease" ? request?.excluded_topics : [],
    };
    if (!eligible(file, targets[kind])) {
      job.invalid = true;
      job.finished = true;
      job.error = "저장된 문서의 분류와 체크리스트 연결을 확인해 주세요.";
    }
    setJobs(list => [...list, job]);
  }

  function updateRisk(fileId, reply) {
    setFiles(current => current.map(file => {
      if (file.fileId !== fileId) return file;
      const risk = { ...file.risk, status: reply.status, jobId: reply.status === "PROCESSING" ? reply.job_id : null };
      if (!file.risk && file.progress.analysisStatus === "COMPLETED") risk.summary = true;
      if (reply.status === "COMPLETED") risk[reply.result.partial ? "partial" : "full"] = true;
      const analysisStatus = risk.full || risk.summary ? "COMPLETED" :
        reply.status === "COMPLETED" ? "PENDING" : reply.status;
      return { ...file, risk, progress: { ...file.progress, analysisStatus } };
    }));
  }

  // 사용자당 동시에 한 건만 접수한다. 재렌더링이나 대화창 전환은 새 요청을 만들지 않는다.
  useEffect(() => {
    if (!next) return;
    const controller = new AbortController();
    const { signal } = controller;
    let ticket = next.ticket;
    function finish(outcome) {
      if (!signal.aborted) setJobs(list => list.map(job => job === next
        ? { ...job, ...outcome, finished: true, ticket } : job));
    }
    async function start() {
      try {
        const reply = next.readFailed ? ticket : await runJob(next.fileId, next.requestId, next.scope, signal, ticket, value => {
          ticket = value;
          updateRisk(next.fileId, value);
        });
        if (!reply) return;
        if (reply.status === "FAILED") {
          finish({ error: reply.message || "분석에 실패했어요." });
          return;
        }
        let result = reply.result;
        if (next.inChat) {
          try {
            const report = await savedSummary(next.fileId, signal, next.excluded, false, result.partial ? "partial" : "risk");
            if (report.source !== "OCR_AGENT" || report.documentTypeCode !== targets[next.kind].code ||
                report.partial !== result.partial) throw new Error();
            result = report;
          } catch {
            // 제외 요청이 있는 경우 필터링되지 않은 결과를 대신 보여주지 않는다.
            finish({ readFailed: true, error: "분석은 완료됐지만 마루가 결과를 읽지 못했어요." });
            return;
          }
        }
        finish({ result });
      } catch (e) {
        finish({ error: failure(e.status) });
      }
    }
    const timer = setTimeout(start, 0);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [next]);

  useEffect(() => {
    if (blocked || !chat || !jobs.length) return;
    const phase = next?.requestId ?? "done-" + jobs.at(-1).requestId;
    if (shown.current === phase) return;
    shown.current = phase;
    chat.show("risk");
  }, [blocked, chat, jobs, next]);

  function retry(job) {
    const newRequest = job.ticket?.status === "FAILED";
    const id = newRequest ? crypto.randomUUID() : job.requestId;
    setJobs(list => list.map(item => item === job ? { ...job, requestId: id, error: null, finished: false } : item));
  }

  const reports = jobs.map(job => {
    const title = targets[job.kind].title;
    if (job.result) return <RiskReport key={job.fileId} file={{ originalName: job.name }}
      title={title} result={job.result} chat={chat} />;
    return <div key={job.fileId} className="agent-reply contract-report" role={job.error ? "alert" : "status"}>
      <strong>{job.name} · 저장 완료</strong>
      <p>{job.error || (job === next ? "위험 분석 중이에요. 모델 준비를 포함해 최대 5분 정도 걸려요." : "분석 순서를 기다리고 있어요.")}</p>
      {job.error && !job.invalid && <button type="button" className="agent-action"
        disabled={Boolean(next)} onClick={() => retry(job)}>{job.readFailed ? "결과 다시 조회" : "저장한 서류로 다시 시도"}</button>}
    </div>;
  });
  const panel = jobs.length > 0 && <section className="doc-card doc-risk">
    <h2>방금 저장한 서류</h2>
    {chat ? <>
      <button type="button" onClick={() => chat.show("risk")}>
        {next ? "마루에서 분석 진행 상황 보기" : "마루에서 분석 결과 확인"}
      </button>
      {createPortal(reports, chat.risk)}
    </> : reports}
    {!next && <button type="button" onClick={() => setJobs([])}>닫기</button>}
  </section>;
  return { enqueue, panel, running: Boolean(next), updateRisk,
    batch: jobs[0]?.requestId,
    pending: fileId => jobs.some(job => job.fileId === fileId && !job.finished),
    forget: fileId => setJobs(list => list.filter(job => job.fileId !== fileId)),
    clear: () => setJobs(list => list.some(job => !job.finished) ? list : []) };
}

function RiskRun({ file, title, busy, scope, chat, onChange, exclusions, onRunning }) {
  const [ticket, setTicket] = useState(() => file.risk?.jobId
    ? { status: "PROCESSING", job_id: file.risk.jobId } : null);
  const [error, setError] = useState("");
  const [running, setRunning] = useState(false);
  const requestId = useRef(null);
  const active = useRef(null);
  useEffect(() => () => {
    active.current?.abort();
    active.current = null;
    onRunning(false);
  }, [onRunning]);

  const run = async (source = null) => {
    if (active.current || busy) return;
    const controller = new AbortController();
    active.current = controller;
    const signal = controller.signal;
    setRunning(true);
    onRunning(true);
    setError("");
    try {
      if (source) {
        const query = new URLSearchParams({ source });
        for (const topic of exclusions ?? []) query.append("exclude", topic);
        const result = await apiRequest(filesPath + "/" + encodeURIComponent(file.fileId) + "/analysis?" + query,
          { signal, cache: "no-store" });
        if (!signal.aborted) {
          setTicket({ status: "COMPLETED", result });
          chat?.show("risk");
        }
        return;
      }
      requestId.current ??= crypto.randomUUID();
      const reply = await runJob(file.fileId, requestId.current, scope, signal, ticket, next => {
        setTicket(next);
        onChange?.(file.fileId, next);
      });
      if (reply) requestId.current = null;
      if (reply?.status === "COMPLETED") chat?.show("risk");
    } catch (e) {
      if (!signal.aborted) {
        if (!source && [404, 409, 422].includes(e.status)) { setTicket(null); requestId.current = null; }
        setError(failure(e.status));
      }
    } finally {
      if (active.current === controller) {
        active.current = null;
        setRunning(false);
        onRunning(false);
      }
    }
  };

  const result = ticket?.status === "COMPLETED" ? ticket.result : null;
  const report = result && <RiskReport result={result} chat={chat} file={file} title={title} />;
  return <>
    <p>{title === "임대차계약서" ? "확인한 계약서 특약을" : "확인한 " + title + " 판독 근거를"} 학원 H200 서버의 자체 모델로 분석해요. 원본 파일은 보내지 않아요.</p>
    <div className="risk-select">
    <button type="button" className="risk-run" onClick={() => run()} disabled={busy || running}>
      {running ? "분석 중…" : ticket?.status === "PROCESSING" ? "진행 상태 다시 조회" :
        ticket?.status === "FAILED" || file.risk?.status === "FAILED" ? "다시 시도" :
        result || file.risk?.full ? "위험 재분석" : "위험 분석 시작"}
    </button>
    {file.risk?.full && <button type="button" disabled={busy || running} onClick={() => run("risk")}>저장된 전체 분석 보기</button>}
    {file.risk?.partial && <button type="button" disabled={busy || running} onClick={() => run("partial")}>저장된 부분 분석 보기</button>}
    </div>
    <div role="status">
      {running && <p>분석을 진행하고 있어요. 모델 준비를 포함해 최대 5분 정도 걸릴 수 있어요.</p>}
      {!running && !error && ticket?.status === "FAILED" && <p>{ticket.message}</p>}
      {!ticket && file.risk?.status === "FAILED" && <p>최근 분석에 실패했어요. 다시 시도해 주세요.</p>}
      {result && (chat ? <>
        <button type="button" onClick={() => chat.show("risk")}>마루에서 위험 분석 결과 보기</button>
        {createPortal(report, chat.risk)}
      </> : report)}
    </div>
    {error && <p role="alert">{error}</p>}
  </>;
}

const kinds = Object.keys(targets);
const searchKey = text => text.normalize("NFKC").toLowerCase().replace(/\s/g, "");
const pageSize = 5;

export default function DocumentRiskPanel({ stage, files, busy, requested, reviewRequest, onRegister, onView, chat, onChange, renderTools }) {
  const [filter, setFilter] = useState("all");
  const [query, setQuery] = useState("");
  const [expanded, setExpanded] = useState(null);
  const [page, setPage] = useState(0);
  const [locked, setLocked] = useState(false);
  const needle = searchKey(query);
  const previous = new Set(files.map(file => file.previousDocumentId).filter(Boolean));
  const rows = files.map(file => {
    const code = file.progress?.documentTypeCode;
    const kind = kinds.find(key => targets[key].code === code) ?? "other";
    const type = types[code] ?? "미분류";
    const date = file.createdAt?.slice(0, 10) ?? "";
    const status = previous.has(file.reviewId) ? "이전 계약서" : states[file.reviewStatus] ?? "검토 대기";
    return { file, kind, type, date, status };
  });
  const matches = rows.filter(({file, kind, type, date, status}) =>
    (filter === "all" || kind === filter) && searchKey([file.originalName, type, date, status].join(" ")).includes(needle));
  const last = Math.max(0, Math.ceil(matches.length / pageSize) - 1);
  const current = Math.min(page, last);
  const visible = matches.slice(current * pageSize, (current + 1) * pageSize);
  const preferred = requested && matches.length > 1 ? matches.filter(row => row.kind === requested) : matches;
  const selected = expanded ?? (preferred.length === 1 ? preferred[0].file.fileId : null);
  const reset = () => { setExpanded(null); setPage(0); };
  const register = kinds.filter(key => targets[key].stage === stage && (filter === key || !files.length));
  return <section className="doc-file-list doc-library" aria-label="내 서류">
    <div className="library-heading">
      <h2>내 서류 <span>{filter !== "all" || needle ? matches.length + " / " : ""}{files.length}</span></h2>
      {register.map(key => <button key={key} type="button" disabled={busy || locked}
        onClick={() => onRegister(key === "lease" ? 2 : targets[key].item)}>{targets[key].title} 등록</button>)}
    </div>
    {files.length > 0 && <div className="library-search">
      <select aria-label="서류 종류 필터" disabled={locked} value={filter} onChange={event => { setFilter(event.target.value); reset(); }}>
        <option value="all">전체 서류</option>
        {kinds.map(key => <option key={key} value={key}>{targets[key].title}</option>)}
        <option value="other">일반·미분류 서류</option>
      </select>
      <label><FiSearch aria-hidden="true" /><input type="search" aria-label="내 서류 검색" placeholder="파일명, 서류 종류, 날짜 검색"
        value={query} disabled={locked} onChange={event => { setQuery(event.target.value); reset(); }} /></label>
    </div>}
    {!files.length ? <p>등록한 서류가 여기에 표시돼요.</p> : !visible.length ? <div className="library-empty">
      <p role="status">조건에 맞는 서류가 없어요.</p>
      <button type="button" onClick={() => { setQuery(""); setFilter("all"); reset(); }}>전체 보기</button>
    </div> : <ul className="library-files">
      {visible.map(({file, kind, type, date, status}) => {
        const target = targets[kind];
        const open = selected === file.fileId;
        const scope = scopeFor(kind, reviewRequest);
        return <li key={file.fileId} className="library-row">
          <div className="library-file">
            <button type="button" className="library-toggle" aria-expanded={open} disabled={locked}
              onClick={() => setExpanded(open ? "" : file.fileId)}>
              <DocumentFileIcon name={file.originalName} />
              <span><b title={file.originalName}>{file.originalName}</b>
                <small>{[type, date, file.size && (file.size / 1048576).toFixed(1) + " MB", status].filter(Boolean).join(" · ")}</small>
              </span>
              <FiChevronDown aria-hidden="true" />
            </button>
            <button type="button" onClick={() => {
              if (!locked) setExpanded(file.fileId);
              onView(file);
            }} aria-label={file.originalName + " 미리보기"}>미리보기</button>
          </div>
          {open && <div className="library-tools">
            {target && (target.stage !== stage
              ? <p>위험 분석은 ‘{target.stage === 0 ? "계약 전" : "계약 시"}’ 단계에서 이용할 수 있어요.</p>
              : eligible(file, target)
                ? <div className="doc-risk">
                    <RiskRun key={scope} scope={scope} onChange={onChange} exclusions={reviewRequest?.excluded_topics}
                      file={file} title={target.title} busy={busy} chat={chat} onRunning={setLocked} />
                  </div>
                : <p>분석하려면 서류 확인 상태와 체크리스트 연결을 확인해 주세요.</p>)}
            {renderTools?.(file, locked)}
          </div>}
        </li>;
      })}
    </ul>}
    {last > 0 && <nav className="library-pages" aria-label="서류 목록 페이지">
      <button type="button" disabled={locked || current === 0} onClick={() => { setPage(current - 1); setExpanded(null); }}>이전</button>
      <span>{current + 1} / {last + 1}</span>
      <button type="button" disabled={locked || current === last} onClick={() => { setPage(current + 1); setExpanded(null); }}>다음</button>
    </nav>}
  </section>;
}
