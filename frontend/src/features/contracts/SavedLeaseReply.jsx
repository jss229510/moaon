import React, { useEffect, useRef, useState } from "react";
import { apiRequest, getServerSession } from "../../utils/apiClient";
import { filesPath } from "./documentReview";
import { explainLease, leaseOptions, savedSummary } from "./savedLeaseAnalysis";
import "./ContractChatReport.css";

function source(file) {
  const date = new Date(file.createdAt);
  const uploaded = file.createdAt && !Number.isNaN(date.getTime()) ? date.toLocaleDateString("ko-KR") + " 등록" : "";
  return [file.originalName || "임대차계약서", uploaded].filter(Boolean).join(" · ");
}

function failure(status) {
  if (status === 401 || status === 403) return "로그인 상태를 확인한 뒤 다시 물어봐 주세요.";
  if ([400, 404, 409].includes(status)) return "선택한 계약서의 분석 결과를 찾을 수 없어요. 서류 연결과 분석 상태를 확인해 주세요.";
  return "저장된 결과를 불러오지 못했어요. 잠시 후 다시 시도해 주세요.";
}

// 답변은 열린 대화창에만 둔다. 다시 질문하거나 창을 닫으면 진행 중인 조회도 취소한다.
export default function SavedLeaseReply({ question, selectedFile, onBack }) {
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
        const files = await apiRequest(filesPath, { signal, cache: "no-store" });
        if (signal.aborted || !valid()) return;
        const options = leaseOptions(files);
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
        const result = await savedSummary(file.fileId, signal, question.excluded);
        if (signal.aborted || !valid()) return;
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
    <section className="agent-reply contract-report saved-lease" aria-label="저장된 임대차계약서 분석 결과">
      {!reply && <p role="status">저장된 임대차계약서 분석 결과를 확인하고 있어요.</p>}
      {reply?.message && <p>{reply.message}</p>}
      {reply?.retry && <button type="button" className="agent-action" onClick={() => choose(null)}>다시 조회</button>}
      {reply?.ready && <>
        <p>분석이 끝난 임대차계약서가 {reply.ready.length}건이에요. 어떤 계약서를 설명해 드릴까요?</p>
        {reply.ready.map(file => <button className="agent-action" key={file.fileId} type="button"
          onClick={() => choose(file.fileId)}>{source(file)}</button>)}
      </>}
      {reply?.file && <>
        <h3>임대차계약서 분석 결과</h3>
        <small>{source(reply.file)}</small>
        {reply.sentences.map((text, index) => <p key={index}>{text}</p>)}
        {reply.notes.length > 0 && <><h4>확인할 내용</h4>
          <ul>{reply.notes.map(({ message, evidence }, index) => <li key={index}>
            {message}
            {evidence && <details><summary>근거 문구 보기</summary><p>{evidence}</p></details>}
          </li>)}</ul>
        </>}
        <small>저장된 분석을 정리했어요. 중요한 금액과 조건은 계약서 원문과 대조해 주세요.</small>
        {reply.multiple && <button className="agent-action" type="button" onClick={() => choose(null)}>다른 계약서 보기</button>}
      </>}
      {onBack && <button className="agent-action" type="button" onClick={onBack}>계약 준비 현황으로</button>}
    </section>
  </>;
}
