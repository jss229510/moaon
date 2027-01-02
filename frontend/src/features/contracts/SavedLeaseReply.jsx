import React, { useEffect, useRef, useState } from "react";
import { apiRequest, getServerSession } from "../../utils/apiClient";
import { chatFilesPath, filesPath, analysisTargets } from "./documentReview";
import { summarizeStages } from "../../pages/documentStages";
import { types } from "./ContractChatReport";
import { explainLease, leaseOptions, savedSummary } from "./savedLeaseAnalysis";
import "./ContractChatReport.css";

function source(file, title) {
  const date = new Date(file.createdAt);
  const uploaded = file.createdAt && !Number.isNaN(date.getTime()) ? date.toLocaleDateString("ko-KR") + " 등록" : "";
  return [file.originalName || title, uploaded].filter(Boolean).join(" · ");
}

function failure(status) {
  if (status === 401 || status === 403) return "로그인 상태를 확인한 뒤 다시 물어봐 주세요.";
  if ([400, 404, 409].includes(status)) return "선택한 서류의 분석 결과를 찾을 수 없어요. 서류 연결과 분석 상태를 확인해 주세요.";
  return "저장된 결과를 불러오지 못했어요. 잠시 후 다시 시도해 주세요.";
}

const statuses = { VERIFIED: "서류 판독 및 자동 체크 완료", MANUAL: "직접 체크", EMPTY: "미준비", NEEDS_REVIEW: "확인 필요" };

function checklistAnswer(snapshot, taxOnly) {
  if (!snapshot?.items || !snapshot.taxParts) throw new Error("준비 상태 누락");
  const { groups, completed, total } = summarizeStages([], {}, {}, snapshot);
  const tax = groups[0].items.find(item => item.id === "tax");
  const lines = tax.parts.map(item => item.name + " · " + (statuses[item.status] ?? "상태 미확인"));
  lines.push("납세증명서 " + tax.parts.filter(item => item.checked).length + "/2 준비 · 두 서류가 모두 준비되면 한 항목으로 계산해요.");
  if (!taxOnly) {
    lines.unshift("전체 " + total + "개 중 " + completed + "개 준비 · " + Math.round(completed * 100 / total) + "%");
    for (const group of groups) {
      lines.push(group.step + " " + group.completed + "/" + group.items.length);
      for (const item of group.items) {
        if (!item.parts) lines.push(item.name + " · " + (statuses[item.status] ?? "상태 미확인"));
      }
    }
  }
  return { lines };
}

// 답변은 열린 대화창에만 둔다. 다시 질문하거나 창을 닫으면 진행 중인 조회도 취소한다.
export default function SavedLeaseReply({ question, selectedFile, onBack }) {
  const title = analysisTargets[question.kind ?? "lease"].title;
  const heading = ({ progress: "서류 준비 현황", tax: "납세증명서 준비 현황", files: "서류 분류 결과" })[question.view]
    ?? title + (question.source === "partial" ? " 부분 분석 결과" : " 분석 결과");
  const session = useRef(getServerSession()?.token);
  const [choice, setChoice] = useState(question.followUp ? selectedFile.current : null);
  const [reply, setReply] = useState(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const valid = () => session.current && session.current === getServerSession()?.token;
    async function read() {
      await Promise.resolve();
      if (signal.aborted || !valid()) return;
      try {
        if (["progress","tax"].includes(question.view)) {
          const status = await apiRequest(chatFilesPath + "/checklist-status", { signal, cache: "no-store" });
          if (!signal.aborted && valid()) setReply(checklistAnswer(status, question.view === "tax"));
          return;
        }
        const files = await apiRequest(question.kind || question.view ? chatFilesPath : filesPath, { signal, cache: "no-store" });
        if (signal.aborted || !valid()) return;
        if (question.view === "files") {
          setReply(files.length ? { lines: files.map(file => {
            const p = file.progress;
            const label = p?.classificationStatus === "COMPLETED" && types[p.documentTypeCode];
            return file.originalName + " · " + (label || "분류 확인 필요") +
              (p?.analysisStatus === "COMPLETED" ? " · 분석 완료" : "");
          }) } : { message: "저장한 서류가 없어요." });
          return;
        }
        const options = leaseOptions(files, question.kind, question.source);
        if (!options.ready || (!choice && options.ready.length > 1)) {
          selectedFile.current = null;
          setReply(options);
          return;
        }
        const file = choice ? options.ready.find(item => item.fileId === choice) : options.ready[0];
        if (!file) {
          setReply({ message: failure(404), retry: true });
          return;
        }
        const result = await savedSummary(file.fileId, signal, question.excluded, false, question.source);
        if (signal.aborted || !valid()) return;
        if (result.documentTypeCode && result.documentTypeCode !== analysisTargets[question.kind ?? "lease"].code)
          throw new Error("서류 종류 불일치");
        selectedFile.current = file.fileId;
        setReply({ file, ...explainLease(result, question), multiple: options.ready.length > 1 });
      } catch (error) {
        if (!signal.aborted && valid()) setReply({ message: failure(error.status), retry: true });
      }
    }
    read();
    return () => controller.abort();
  }, [question, choice, attempt, selectedFile]);

  function choose(id) {
    selectedFile.current = null;
    setReply(null);
    setChoice(id);
    setAttempt(n => n + 1);
  }
  if (!session.current || session.current !== getServerSession()?.token) return <p className="agent-reply">{failure(401)}</p>;
  return <>
    <p className="agent-question">{question.text}</p>
    <section className="agent-reply contract-report saved-lease" aria-label={"저장된 " + heading}>
      {!reply && <p role="status">저장된 서류를 확인하고 있어요.</p>}
      {reply?.lines && <><h3>{heading}</h3>{reply.lines.map((line, index) => <p key={index}>{line}</p>)}</>}
      {reply?.message && <p>{reply.message}</p>}
      {reply?.retry && <button type="button" className="agent-action" onClick={() => choose(null)}>다시 조회</button>}
      {reply?.ready && <>
        <p>{title} 분석 결과가 {reply.ready.length}건이에요. 설명할 서류를 선택해 주세요.</p>
        {reply.ready.map(file => <button className="agent-action" key={file.fileId} type="button"
          onClick={() => choose(file.fileId)}>{source(file, title)}</button>)}
      </>}
      {reply?.file && <>
        <h3>{heading}</h3>
        <small>{source(reply.file, title)}</small>
        {reply.sentences.map((text, index) => <p key={index}>{text}</p>)}
        {reply.notes.length > 0 && <><h4>확인할 내용</h4>
          <ul>{reply.notes.map(({ message, evidence }, index) => <li key={index}>
            {message}
            {evidence && <details><summary>근거 문구 보기</summary><p>{evidence}</p></details>}
          </li>)}</ul>
        </>}
        <small>저장된 분석을 정리했어요. 중요한 내용은 서류 원문과 대조해 주세요.</small>
        {reply.multiple && <button className="agent-action" type="button" onClick={() => choose(null)}>다른 서류 보기</button>}
      </>}
      {onBack && <button className="agent-action" type="button" onClick={onBack}>계약 준비 현황으로</button>}
    </section>
  </>;
}
