import React, { useEffect, useRef, useState } from "react";
import { apiRequest } from "../../utils/apiClient";
import { fields, filesPath, draftRoute } from "./documentReview";
import "./DocumentReview.css";

function usePreview(source) {
  const [url, setUrl] = useState("");
  useEffect(() => {
    if (!source) return;
    const blob = typeof source === "string"
      ? new Blob([Uint8Array.from(atob(source), c => c.charCodeAt(0))], { type: "application/pdf" })
      : new Blob([source], { type: ["image/png","image/jpeg"].includes(source.type) ? source.type : "application/pdf" });
    const next = URL.createObjectURL(blob);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [source]);
  return url;
}

function discard(id) {
  if (id) apiRequest(filesPath + "/drafts/" + id, { method: "DELETE" }).catch(() => {});
}

export default function DocumentReviewModal({ file, itemId, previousFileId, onClose, onSaved }) {
  const dialog = useRef(null);
  const [draft, setDraft] = useState(null);
  const [data, setData] = useState({});
  const [editing, setEditing] = useState(false);
  const [original, setOriginal] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState("read");
  const [error, setError] = useState("");
  const [used, setUsed] = useState(0);
  const current = useRef(null);
  const source = usePreview(file);
  const masked = usePreview(draft?.pdf);
  const active = useRef(false);
  const read = async (id) => {
    setError(""); setBusy("read"); setConfirmed(false);
    if (id) setUsed(n => Math.min(3, n + 1));
    try {
      const next = await apiRequest(draftRoute(itemId, id), {
        method: "POST", headers: { "Content-Type": "application/octet-stream" }, body: file,
      });
      if (!active.current) { discard(next.id); return; }
      current.current = next.id;
      setDraft(next); setData(next.fields); setOriginal(false); setEditing(false);
      setUsed(next.retryCount);
    } catch (e) { setError(e.message || "서류를 판독하지 못했어요."); }
    finally { setBusy(""); }
  };

  useEffect(() => {
    const el = dialog.current;
    el.showModal();
    active.current = true;
    const start = setTimeout(() => read(), 0);
    return () => {
      clearTimeout(start);
      active.current = false;
      discard(current.current);
      el.close();
    };
  }, []);

  const save = async () => {
    if (busy || !draft || !confirmed || original) return;
    setBusy("save"); setError("");
    try {
      const stored = await apiRequest(filesPath + "/confirm", {
        method: "POST",
        body: JSON.stringify({ id: draft.id, retryCount: draft.retryCount, confirmed, fields: data, previousFileId }),
      });
      current.current = null;
      onSaved(stored);
    } catch (e) { setError(e.message || "저장하지 못했어요."); setBusy(""); }
  };
  const update = (key, value) => { setConfirmed(false); setData(prev => ({ ...prev, [key]: value })); };
  const missing = !draft && !busy;
  return <dialog ref={dialog} className="mo-review" aria-labelledby="review-title"
    onCancel={event => { event.preventDefault(); if (busy !== "save") onClose(); }}>
    <header>
      <div><strong id="review-title">{previousFileId ? "수정 계약서 확인" : "서류 인식 결과 확인"}</strong>
        <small>{file.name}</small></div>
      <button type="button" onClick={onClose} disabled={busy === "save"} aria-label="검토 취소">닫기</button>
    </header>
    <div className="mo-review-body">
      <section className="mo-paper">
        <div>{["마스킹 열람본","원본 대조"].map((label,index) =>
          <button type="button" key={label} aria-pressed={original === Boolean(index)}
            onClick={() => setOriginal(Boolean(index))}>{label}</button>)}</div>
        {original && file.type.startsWith("image/") ? <img src={source} alt="기기의 원본" /> :
          (original ? source : masked) ? <iframe title={original ? "원본" : "마스킹본"} src={original ? source : masked} /> :
          <p role="status">{busy ? "문자를 읽고 개인정보를 가리고 있어요…" : "열람본을 만들 수 없어요."}</p>}
      </section>
      <section className="mo-fields">
        {error && <p role="alert">{error}</p>}
        {draft && <>
          <h3>{draft.classification.documentName || "서류 종류 확인 필요"}</h3>
          <p>원본과 대조해 오인식만 바로잡아 주세요. 직접 수정한 내용은 추출 정보에 반영되며 열람본은 바뀌지 않아요.</p>
          {Object.entries(fields).filter(([key]) => Object.hasOwn(data,key)).map(([key,label]) =>
            <label key={key}>{label}{key.endsWith("Won") && " (원)"}
              {key === "leaseType" ? <select disabled={!editing || !!busy} value={data[key]} onChange={e => update(key,e.target.value)}>
                <option value="">미확인</option><option value="JEONSE">전세</option><option value="MONTHLY">월세</option></select> :
                key === "specialClauses" ? <textarea rows={5} maxLength={3000} readOnly={!editing || !!busy} value={data[key]}
                  onChange={e => update(key,e.target.value)} placeholder="인식된 특약 없음" /> :
                <input type={key.endsWith("Date") ? "date" : "text"} inputMode={key.endsWith("Won") ? "numeric" : undefined}
                  readOnly={!editing || !!busy} value={data[key]} onChange={e => update(key,e.target.value.replaceAll(",",""))} placeholder="미확인" />}
            </label>)}
          <p>판독한 문자로 재구성한 PDF만 저장해요. 누락되거나 잘못 읽힌 부분이 있을 수 있어요. 개인정보가 남으면 저장하지 마세요.</p>
          <label className="mo-confirm"><input type="checkbox" checked={confirmed} disabled={!!busy || original}
            onChange={e => setConfirmed(e.target.checked)} />열람본의 모든 쪽과 입력값에 개인정보가 없음을 확인했어요.</label>
        </>}
        {busy && <p role="status">{busy === "save" ? "마스킹본을 저장 중이에요…" : "로컬 인식 중이에요. 잠시 기다려 주세요."}</p>}
      </section>
    </div>
    <footer>
      <button type="button" disabled={!!busy || used >= 3} onClick={() => read(draft?.id)}>
        {missing ? "다시 시도" : "다시 인식 · " + (3-used) + "회 남음"}</button>
      <button type="button" disabled={!!busy || !draft || !Object.keys(data).length} aria-pressed={editing}
        onClick={() => setEditing(!editing)}>{editing ? "수정 마치기" : "직접 수정"}</button>
      <button type="button" className="mo-primary" disabled={!!busy || !confirmed || original} onClick={save}>확인 및 저장</button>
    </footer>
  </dialog>;
}
