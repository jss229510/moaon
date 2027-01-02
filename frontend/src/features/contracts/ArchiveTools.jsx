import React, { useState } from "react";
import { apiRequest } from "../../utils/apiClient";
import { fields, states, filesPath, compareFields, showValue } from "./documentReview";
import DocumentReviewModal from "./DocumentReviewModal";

export async function downloadMasked(file) {
  const blob = await apiRequest(filesPath + "/" + encodeURIComponent(file.fileId) + "?download=true", { responseType: "blob" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = file.originalName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

export function ArchiveTools({ file, files, refresh, canReview = true, onAnalyze, onPreview, children }) {
  const [error,setError] = useState("");
  const [busy,setBusy] = useState(false);
  const [note,setNote] = useState(file.revisionRequest ?? "");
  const [revision,setRevision] = useState(null);
  const parent = files.find(p => p.reviewId === file.previousDocumentId);
  const child = files.find(p => p.previousDocumentId === file.reviewId);
  const changed = compareFields(parent?.fields,file.fields);
  const lease = file.progress?.documentTypeCode === "LEASE_CONTRACT";
  const perform = async fn => {
    setBusy(true); setError("");
    try { await fn(); } catch (e) { setError(e.message || "처리하지 못했어요."); }
    finally { setBusy(false); }
  };
  const update = status => perform(async () => {
    await apiRequest(filesPath + "/" + encodeURIComponent(file.fileId) + "/status", {
      method:"PUT",body:JSON.stringify({status, revisionRequest:note}),
    });
    await refresh();
  });
  return <section className="mo-history">
    {!onPreview && <div className="mo-history-head">
      <span>{child ? "이전 계약서" : states[file.reviewStatus] ?? "대기"}</span>
      <button type="button" disabled={busy} onClick={() => perform(() => downloadMasked(file))}>마스킹본 다운로드</button>
    </div>}
    <details>
      <summary>저장한 정보와 검토 내역</summary>
      {children}
      <dl>{Object.entries(file.fields ?? {}).map(([k,v]) => <React.Fragment key={k}>
        <dt>{fields[k]}</dt><dd>{showValue(k,v)}</dd></React.Fragment>)}</dl>
      {file.verification && <p>재인식 {file.verification.retryCount}회 · 직접 수정 {file.verification.correctedFields.map(k=>fields[k]).join(", ") || "없음"}</p>}
      {file.revisionRequest && <p>요청 내용 · {file.revisionRequest}</p>}
      {parent && <>
        <h4>이전 계약서와 비교</h4>
        <p>요청 사항 · {parent.revisionRequest}</p>
        {onPreview
          ? <button type="button" onClick={() => onPreview(parent)}>이전 계약서 미리보기</button>
          : <button type="button" onClick={() => perform(() => downloadMasked(parent))}>이전 계약서 다운로드</button>}
        {changed.length ? changed.map(k => <p key={k}>{fields[k]} · {showValue(k,parent.fields?.[k])} → {showValue(k,file.fields?.[k])}</p>)
          : <p>확정된 추출값에서 변경이 발견되지 않았어요.</p>}
        <p>두 문서의 추출값 비교예요. 실제 요청이 반영됐는지 문서와 대조해 주세요.</p>
      </>}
      {!child && canReview && <>
        {lease && <>
          <label>수정 요청 메모
            <textarea maxLength={3000} placeholder="개인정보를 제외하고 협의할 내용을 적어 주세요." value={note} onChange={e=>setNote(e.target.value)} />
          </label>
          <button type="button" disabled={busy || !note.trim()} onClick={() => update("REVISION_REQUESTED")}>수정 요청 상태 저장</button>
          <p>메모와 상태만 저장해요. 상대방에게 전송하지 않아요.</p>
          {file.reviewStatus === "REVISION_REQUESTED" && <label className="mo-new-version">수정본 등록
            <input type="file" accept=".pdf,.jpg,.jpeg,.png" disabled={busy}
              onChange={e=>{ setRevision(e.target.files[0]); e.target.value=""; }} /></label>}
        </>}
        <button type="button" disabled={busy} onClick={() => update(file.reviewStatus === "COMPLETED" ? "NEEDS_REVIEW" : "COMPLETED")}>
          {file.reviewStatus === "COMPLETED" ? "다시 검토" : "검토 완료"}</button>
      </>}
    </details>
    {error && <p role="alert">{error}</p>}
    {revision && <DocumentReviewModal file={revision} previousFileId={file.fileId} itemId={2}
      onClose={()=>setRevision(null)} onSaved={(stored, kind)=>{
        setRevision(null);
        onAnalyze(stored, kind);
        perform(refresh);
      }} />}
  </section>;
}

export function ContractArchive({ files, refresh, showDescription = true, onAnalyze }) {
  if (!files.length) return null;
  return <section className="mo-archive">
    <h2>내 마스킹 서류 · {files.length}</h2>
    {showDescription && <p>저장한 서류와 이전 계약서를 내려받거나 검토를 이어갈 수 있어요.</p>}
    {files.map(file => <article key={file.fileId}>
      <strong>{file.originalName}</strong>
      <time>{new Date(file.createdAt).toLocaleDateString("ko-KR")}</time>
      <ArchiveTools file={file} files={files} refresh={refresh} onAnalyze={onAnalyze} />
    </article>)}
  </section>;
}
