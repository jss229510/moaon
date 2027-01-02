import React, { useEffect, useRef, useState } from "react";
import { apiRequest } from "../../utils/apiClient";
import { analysisTargets, checklistChoices, fields, filesPath, draftRoute } from "./documentReview";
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

export default function DocumentReviewModal({ file, itemId, previousFileId, items = [], policies = [], onClose, onSaved }) {
  const dialog = useRef(null);
  const [draft, setDraft] = useState(null);
  const [data, setData] = useState({});
  const [editing, setEditing] = useState(false);
  const [original, setOriginal] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [purpose, setPurpose] = useState("");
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
      setDraft(next); setData(next.fields); setOriginal(false); setEditing(false); setPurpose("");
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

  const target = draft?.itemId ?? itemId;
  const code = draft?.classification.documentTypeCode;
  const unclassified = draft && (!code || code === "UNKNOWN" || draft.classification.needsReview);
  const choices = unclassified || target != null ? [] : checklistChoices(code, items, policies);
  const needsPurpose = choices.length > 1;
  const selected = needsPurpose ? choices.find(item => String(item.id) === purpose) : null;
  const canSave = !!draft && !busy && confirmed && !original && (!needsPurpose || !!selected);
  const kind = draft?.classification.needsReview === false && Object.keys(analysisTargets).find(key => {
    const rule = analysisTargets[key];
    return draft.classification.documentTypeCode === rule.code && (target == null || String(target) === rule.item);
  });
  const saving = useRef(false);
  const save = async (analyze = false) => {
    if (saving.current || !canSave) return;
    saving.current = true;
    setBusy("save"); setError("");
    let stored;
    try {
      stored = await apiRequest(filesPath + "/confirm", {
        method: "POST",
        body: JSON.stringify({ id: draft.id, retryCount: draft.retryCount, confirmed, fields: data, previousFileId }),
      });
    } catch (e) {
      saving.current = false;
      setError(e.message || "저장하지 못했어요."); setBusy("");
      return;
    }
    current.current = null;
    if (active.current) onSaved(stored, analyze ? kind : null, selected?.id);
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
          {unclassified && <p role="status">체크리스트에 맞는 서류를 확인하지 못했어요. 다시 인식하거나 저장만 할 수 있어요. 자동 체크는 되지 않아요.</p>}
          {needsPurpose && <label>어디에 사용할 서류인가요?
            <select aria-label="서류 사용 목적" value={purpose} disabled={!!busy}
              onChange={event => { setPurpose(event.target.value); setConfirmed(false); }}>
              <option value="">사용 목적 선택</option>
              {choices.map(item => <option key={item.id} value={item.id}>{item.step} · {item.name}</option>)}
            </select>
          </label>}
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
      {kind && <div className="mo-analysis-choice">
        <strong>서류를 저장하고 AI로 분석할까요?</strong>
        <p>마스킹본을 저장한 뒤 {kind === "lease" ? "확인한 특약" : "판독한 근거"}만 H200 서버의 자체 AI로 분석해요. 원본은 보내지 않아요.</p>
      </div>}
      <button type="button" disabled={!!busy || used >= 3} onClick={() => read(draft?.id)}>
        {missing ? "다시 시도" : "다시 인식 · " + (3-used) + "회 남음"}</button>
      <button type="button" disabled={!!busy || !draft || !Object.keys(data).length} aria-pressed={editing}
        onClick={() => setEditing(!editing)}>{editing ? "수정 마치기" : "직접 수정"}</button>
      {kind && <button type="button" disabled={!canSave}
        onClick={() => save()}>저장만</button>}
      <button type="button" className="mo-primary" disabled={!canSave}
        onClick={() => save(Boolean(kind))}>{kind ? "저장 및 분석" : "확인 및 저장"}</button>
    </footer>
  </dialog>;
}
