// 서류 화면을 표시합니다.
import React, { useEffect, useRef, useState } from "react";
import { apiRequest } from "../utils/apiClient";
import PageHeader from "../components/PageHeader";
import DocumentFileIcon from "../components/DocumentFileIcon";
import { loadUserState, saveUserState } from "../utils/userStateSync";
import "./DocumentsPage.css";

const MAX_BYTES = 10 * 1024 * 1024;
const ACCEPT = ".pdf,.png,.jpg,.jpeg";
import { applySharing, changePreparation, restoreChecks, sharingCandidate, summarizeStages } from "./documentStages";

function ShareDialog({ request, busy, onApply, onDismiss }) {
  const ref = useRef(null);
  const [confirmed, setConfirmed] = useState(false);
  useEffect(() => {
    const dialog = ref.current;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  const { source, target, fileIds } = request;
  return (
    <dialog ref={ref} className="doc-dialog doc-share" aria-labelledby="doc-share-title"
      onCancel={event => { event.preventDefault(); if (!busy) onDismiss(); }}>
      <div className="doc-dialog-body">
        <h2 id="doc-share-title">다른 단계에도 적용할까요?</h2>
        <p>현재 항목 · {source.step} › {source.name}</p>
        <label className="doc-check-label">
          <input type="checkbox" checked={confirmed} disabled={busy}
            onChange={event => setConfirmed(event.target.checked)} />
          <strong>{target.step} › {target.name}</strong>
        </label>
        <p>두 항목 모두 같은 임대인의 신분을 확인하는 경우에만 선택하세요.</p>
        <p>{fileIds.length ? `파일 ${fileIds.length}개를 함께 연결합니다. 파일을 삭제하면 두 항목에서 모두 사라집니다.`
          : "체크 상태만 적용합니다. 이후 각 항목은 따로 해제할 수 있어요."}</p>
        {request.error && <p role="alert">{request.error}</p>}
        <footer>
          <button type="button" disabled={busy} onClick={onDismiss}>현재 단계만 적용</button>
          <button type="button" disabled={!confirmed || busy} onClick={onApply}>함께 적용</button>
        </footer>
      </div>
    </dialog>
  );
}

function TaxChecklist({ item, busy, onCheck }) {
  const { id, name, checked, parts, legacyCount } = item;
  const ready = parts.filter(part => part.checked).length;
  const partial = ready === 1;
  const [open, setOpen] = useState(partial || legacyCount > 0);
  const box = useRef(null);
  const panelId = React.useId();
  useEffect(() => {
    box.current.indeterminate = partial;
    if (partial || legacyCount) setOpen(true);
  }, [partial, legacyCount]);
  return (
    <li className={`doc-tax ${checked ? "is-ready" : partial ? "is-partial" : ""}`}>
      <label className="doc-check-label">
        <input ref={box} type="checkbox" checked={checked} disabled={busy}
          onChange={event => onCheck(id, event.target.checked)} />
        <b>{name}</b>
      </label>
      <button type="button" aria-expanded={open} aria-controls={panelId}
        aria-label={`납세증명서 세부 항목 ${ready}/2 ${open ? "접기" : "펼치기"}`}
        onClick={() => setOpen(!open)}>{ready}/2 <span aria-hidden="true">{open ? "⌃" : "⌄"}</span></button>
      <div id={panelId} hidden={!open} className="doc-tax-parts">
        {parts.map(part => (
          <label className="doc-check-label" key={part.id}>
            <input type="checkbox" checked={part.checked} disabled={busy}
              onChange={event => onCheck(part.id, event.target.checked)} />
            {part.name}
            {part.count > 0 && <small>파일 {part.count}개</small>}
          </label>
        ))}
        {partial && <p role="status">{parts.find(part => !part.checked).name}가 더 필요해요.</p>}
        {legacyCount > 0 && <p>기존 파일 {legacyCount}개는 국세와 지방세 구분이 없어요. 내용을 확인한 뒤 직접 체크해 주세요.</p>}
      </div>
    </li>
  );
}

function StageChecklist({ group, busy, onCheck }) {
  const { title, items, completed, optional } = group;
  return (
    <section className="doc-card doc-stages">
      <div className="doc-check-head">
        <h2 aria-live="polite">{title}</h2>
        <span>{optional && "선택 "}{completed} / {items.length} 준비</span>
      </div>
      <div className="doc-progress" role="progressbar" aria-label={title + " 준비율"}
        aria-valuenow={completed} aria-valuemin={0} aria-valuemax={items.length}>
        <div key={title} style={{ transform: `scaleX(${completed / items.length})` }} />
      </div>
      <p>준비한 서류는 직접 체크하세요. 항목에 파일을 올리면 자동으로 체크돼요.</p>
      <ul className="doc-check-items">
        {items.map(item => {
          const { id, name, count, checked, classified, mismatch } = item;
          if (item.parts) return <TaxChecklist key={id} item={item} busy={busy} onCheck={onCheck} />;
          return (
          <li key={id} className={checked ? "is-ready" : undefined}>
            <label className="doc-check-label">
              <input type="checkbox" checked={checked} disabled={busy}
                onChange={(event) => onCheck(id, event.target.checked)} />
              <span>
                <b>{name}</b>
                {count > 0 && <small>파일 {count}개</small>}
              </span>
            </label>
            {mismatch ? <em className="pending">분류 불일치</em>
              : classified && <em className="done">AI 분류됨</em>}
          </li>
          );
        })}
      </ul>
    </section>
  );
}

function verifiedDocumentIndex(documentType) {
  const type = typeof documentType === "string" ? documentType.replace(/\s/g, "") : "";
  if (/^(임대차계약서|주택임대차계약서)$/.test(type)) return 2;
  if (/^(주민등록등본|주민등록표등본)$/.test(type)) return 1;
  if (/^(신분확인서류|주민등록증|운전면허증|여권)$/.test(type)) return 0;
  if (/^(소득증빙서류|소득금액증명원|원천징수영수증)$/.test(type)) return 3;
  if (/^(통장사본|계좌사본)$/.test(type)) return 4;
  return null;
}

function fileIsValid(file) {
  if (!/\.(pdf|png|jpe?g)$/i.test(file.name)) return "PDF, PNG, JPG 파일만 올릴 수 있어요.";
  if (!file.size || file.size > MAX_BYTES) return "파일당 최대 10MB까지 올릴 수 있어요.";
  return "";
}

function formatSize(bytes) {
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function AnalysisContent({ analysis, overview, onPreview }) {
  const fields = [["보증금", analysis.deposit], ["월세", analysis.monthlyRent], ["계약기간", analysis.period]];
  const found = fields.filter(([, value]) => value).length;
  const warnings = Array.isArray(analysis.warnings) ? analysis.warnings : [];
  return <>
    <p className="doc-disclaimer">AI가 원본에서 읽은 내용입니다. 실제 계약 조건은 원본과 직접 대조해 주세요.</p>
    <div className="doc-analysis-fields">{fields.map(([label, value]) => <div key={label}><span>{label}</span><b>{value || "문서에서 확인되지 않음"}</b></div>)}</div>
    <div className="doc-analysis-columns">
      <section className="doc-analysis-box"><h3>계약 주요 항목</h3><div className="doc-donut" style={{ "--complete": `${found / fields.length * 100}%` }}><strong>{found}/{fields.length}</strong><small>확인된 항목</small></div><p>계약서에서 읽힌 금액과 기간만 표시합니다. 검토 점수는 산정하지 않습니다.</p></section>
      <section className="doc-analysis-box">
        <h3>단계별 서류 준비 현황</h3>
        <ul>{overview.groups.map(({ title, items, completed, optional }) => (
          <li key={title}><span>{title}{optional && " (선택)"}</span><b>{completed} / {items.length}</b></li>
        ))}</ul>
      </section>
    </div>
    <section className="doc-analysis-box"><h3>확인할 내용 {warnings.length}건</h3>{warnings.length ? <ul className="doc-warnings">{warnings.map((warning, index) => <li key={`${warning.message}-${index}`}><span>{warning.message}</span><small>원문: {warning.evidence}</small><button type="button" onClick={onPreview}>원본 보기</button></li>)}</ul> : <p>AI가 근거 문구와 함께 표시한 확인 사항이 없습니다. 중요한 조항은 원본에서 직접 확인해 주세요.</p>}</section>
    <p className="doc-disclaimer">AI 분석은 참고용이며 법률 자문이 아니에요.</p>
  </>;
}

function DocumentsPage({ onNotify, embedded = false, children }) {
  const [activeStage, setActiveStage] = useState(0);
  const [files, setFiles] = useState([]);
  const [verifiedFiles, setVerifiedFiles] = useState({});
  const [fileTypes, setFileTypes] = useState({});
  const [checks, setChecks] = useState({});
  const [sharing, setSharing] = useState(null);
  const [uploadTarget, setUploadTarget] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [analysis, setAnalysis] = useState(null);
  const [analysisFile, setAnalysisFile] = useState(null);
  const [preview, setPreview] = useState(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const previewRequest = useRef(0);
  useEffect(() => () => { previewRequest.current += 1; }, []);
  useEffect(() => {
    const url = preview?.url;
    return () => { if (url) URL.revokeObjectURL(url); };
  }, [preview?.url]);
  const inputRef = useRef(null);
  const targetIndexRef = useRef(null);
  const dialogRef = useRef(null);

  useEffect(() => {
    let cancelled = false;
    Promise.all([apiRequest("/api/my/contract-files"), loadUserState("documents")])
      .then(([storedFiles, saved]) => {
        if (cancelled) return;
        setFiles(Array.isArray(storedFiles) ? storedFiles : []);
        const fileIds = new Set(Array.isArray(storedFiles) ? storedFiles.map((file) => String(file.fileId)) : []);
        setVerifiedFiles(saved?._verifiedFiles && typeof saved._verifiedFiles === "object"
          ? Object.fromEntries(Object.entries(saved._verifiedFiles).filter(([id, index]) => fileIds.has(id) && Number.isInteger(index) && index >= 0 && index <= 4))
          : {});
        setFileTypes(saved?._fileTypes && typeof saved._fileTypes === "object" ? saved._fileTypes : {});
        setChecks(restoreChecks(saved?._checks));
      })
      .catch(() => { if (!cancelled) setError("서류 목록을 불러오지 못했어요. 로그인 상태와 서버 연결을 확인해 주세요."); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, []);

  const saveDocuments = (changes) => saveUserState("documents", {
    _verifiedFiles: verifiedFiles, _fileTypes: fileTypes, _checks: checks, ...changes,
  });

  const offerSharing = (id, fileIds = []) => {
    const candidate = sharingCandidate(overview.groups, id);
    if (candidate) setSharing({ ...candidate, fileIds });
  };

  const confirmSharing = async () => {
    const changes = applySharing(sharing, checks, fileTypes);
    setBusy(true);
    try {
      await saveDocuments(changes);
      setChecks(changes._checks);
      setFileTypes(changes._fileTypes);
      setSharing(null);
    } catch {
      setSharing({ ...sharing, error: "현재 단계만 저장됐어요. 다시 시도해 주세요." });
    } finally {
      setBusy(false);
    }
  };

  const changeCheck = async (id, checked) => {
    const next = changePreparation(checks, id, checked);
    setBusy(true);
    setError("");
    setChecks(next);
    try {
      await saveDocuments({ _checks: next });
      if (checked) offerSharing(id);
    } catch {
      setChecks(checks);
      setError("체크 상태를 저장하지 못했어요. 다시 시도해 주세요.");
    } finally {
      setBusy(false);
    }
  };

  const chooseFile = (index = null) => {
    targetIndexRef.current = index;
    inputRef.current?.click();
  };

  const uploadFiles = async (chosen) => {
    if (!chosen.length || busy || loading) { targetIndexRef.current = null; return; }
    const target = targetIndexRef.current ?? uploadItems.find(item => String(item.id) === uploadTarget)?.id;
    const rejected = chosen.map((file) => ({ name: file.name, reason: fileIsValid(file) })).find((item) => item.reason);
    if (rejected) { setError(`${rejected.name}: ${rejected.reason}`); targetIndexRef.current = null; return; }
    setError("");
    setBusy(true);
    try {
      const nextFileTypes = { ...fileTypes };
      const uploadedIds = [];
      for (const file of chosen) {
        const body = new FormData();
        body.append("file", file);
        const uploaded = await apiRequest("/api/my/contract-files", { method: "POST", body });
        uploadedIds.push(uploaded.fileId);
        setFiles((current) => [uploaded, ...current]);
        if (target != null) nextFileTypes[uploaded.fileId] = target;
      }
      if (target != null) {
        const nextChecks = { ...checks };
        if (nextChecks[target] === false) delete nextChecks[target];
        await saveDocuments({ _fileTypes: nextFileTypes, _checks: nextChecks });
        setChecks(nextChecks);
        setFileTypes(nextFileTypes);
        offerSharing(target, uploadedIds);
      }
      onNotify?.(target != null ? "선택한 항목에 파일을 등록했어요." : "파일을 저장했어요. 분석에서 지원하는 서류는 자동으로 연결돼요.");
    } catch (failure) {
      setError(failure.message || "파일을 저장하지 못했어요.");
    } finally {
      setBusy(false);
      targetIndexRef.current = null;
    }
  };

  const openPreview = async (file) => {
    if (embedded) {
      const request = ++previewRequest.current;
      setPreviewLoading(true);
      setError("");
      try {
        const blob = await apiRequest(`/api/my/contract-files/${encodeURIComponent(file.fileId)}`, { responseType: "blob" });
        if (request !== previewRequest.current) return;
        if (!["application/pdf", "image/png", "image/jpeg"].includes(blob.type.split(";")[0])) throw new Error("이 파일 형식은 화면에서 미리 볼 수 없습니다.");
        setPreview({ url: URL.createObjectURL(blob), type: blob.type, file });
      } catch (failure) {
        if (request === previewRequest.current) setError(failure.message || "원본 파일을 열지 못했어요.");
      } finally {
        if (request === previewRequest.current) setPreviewLoading(false);
      }
      return;
    }
    const windowRef = window.open("", "_blank");
    if (!windowRef) { setError("팝업 차단을 해제한 뒤 다시 시도해 주세요."); return; }
    try {
      const blob = await apiRequest(`/api/my/contract-files/${encodeURIComponent(file.fileId)}`, { responseType: "blob" });
      const url = URL.createObjectURL(blob);
      windowRef.location.href = url;
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch {
      windowRef.close();
      setError("원본 파일을 열지 못했어요.");
    }
  };

  const deleteFile = async (file) => {
    setBusy(true);
    setError("");
    try {
      await apiRequest(`/api/my/contract-files/${encodeURIComponent(file.fileId)}`, { method: "DELETE" });
      setFiles((current) => current.filter((item) => item.fileId !== file.fileId));
      previewRequest.current += 1;
      setPreviewLoading(false);
      if (preview?.file.fileId === file.fileId) setPreview(null);
      const nextVerifiedFiles = { ...verifiedFiles };
      delete nextVerifiedFiles[file.fileId];
      setVerifiedFiles(nextVerifiedFiles);
      const nextFileTypes = { ...fileTypes };
      delete nextFileTypes[file.fileId];
      setFileTypes(nextFileTypes);
      await saveDocuments({ _verifiedFiles: nextVerifiedFiles, _fileTypes: nextFileTypes });
      if (analysisFile?.fileId === file.fileId) { dialogRef.current?.close(); setAnalysis(null); setAnalysisFile(null); }
      onNotify?.("파일을 삭제했어요.");
    } catch { setError("파일을 삭제하지 못했어요."); }
    finally { setBusy(false); }
  };

  const analyze = async (file) => {
    setBusy(true);
    setError("");
    try {
      const result = await apiRequest(`/api/my/contract-files/${encodeURIComponent(file.fileId)}/analyze`, { method: "POST" });
      const verifiedIndex = verifiedDocumentIndex(result.documentType);
      const nextVerifiedFiles = { ...verifiedFiles };
      if (verifiedIndex !== null) nextVerifiedFiles[file.fileId] = verifiedIndex;
      else delete nextVerifiedFiles[file.fileId];
      await saveDocuments({ _verifiedFiles: nextVerifiedFiles });
      setVerifiedFiles(nextVerifiedFiles);
      setAnalysis(result);
      setAnalysisFile(file);
      if (embedded) openPreview(file);
      else dialogRef.current?.showModal();
      if (fileTypes[file.fileId] == null && verifiedFiles[file.fileId] !== verifiedIndex
        && checks[verifiedIndex] !== false) offerSharing(verifiedIndex, [file.fileId]);
    } catch (failure) { setError(failure.message || "계약서를 분석하지 못했어요."); }
    finally { setBusy(false); }
  };

  const downloadResult = () => {
    if (!analysis) return;
    const url = URL.createObjectURL(new Blob([JSON.stringify(analysis, null, 2)], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "contract-analysis.json";
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const overview = summarizeStages(files, fileTypes, verifiedFiles, checks);
  const uploadItems = overview.groups[activeStage].items.flatMap(item => item.parts ?? [item]);
  const warnings = Array.isArray(analysis?.warnings) ? analysis.warnings : [];

  const stageNavigation = (
    <div className="doc-stage-overview">
      <div className="doc-total" role="status">
        <strong>전체 준비율 <small>선택 항목 포함</small></strong>
        <span>{loading ? "불러오는 중…" : <>{overview.completed} / {overview.total}개
          <b>{Math.round(100 * overview.completed / overview.total)}%</b></>}</span>
      </div>
      <nav className="doc-steps" aria-label="계약 단계별 서류">
        {overview.groups.map(({ step, completed, items }, index) => (
          <button key={step} type="button" aria-current={activeStage === index ? "step" : undefined}
            onClick={() => { setActiveStage(index); setUploadTarget(""); }}>
            <i aria-hidden="true">{completed === items.length ? "✓" : index + 1}</i>
            {step}
            <small>{loading ? "…" : `${completed} / ${items.length}`}</small>
            <span className="doc-step-meter" aria-hidden="true">
              <span style={{ transform: `scaleX(${completed / items.length})` }} />
            </span>
          </button>
        ))}
      </nav>
    </div>
  );

  return <section className={`doc-page${embedded ? " is-embedded" : ""}`}>
    {embedded ? stageNavigation : (
      <PageHeader title="서류 검토" description="계약서와 신청 서류를 올려 AI 분석 결과와 준비 상태를 확인할 수 있어요.">
        {stageNavigation}
      </PageHeader>
    )}
    {error && <p className="doc-error" role="alert">{error}</p>}
    <div className={embedded ? "doc-review-workspace" : undefined}>
    {embedded && <aside className="doc-original-pane" aria-label="계약서 원문">
      <header><h2>계약서 원문</h2><span>{preview?.file.originalName || "서류를 선택해 주세요"}</span></header>
      {previewLoading ? <p className="doc-original-empty" role="status">원문을 불러오는 중…</p> : preview ? <div className="doc-original-viewer">{preview.type.startsWith("image/") ? <img src={preview.url} alt={`${preview.file.originalName} 원문`} /> : <iframe src={preview.url} title={`${preview.file.originalName} 원문`} />}</div> : <div className="doc-original-empty"><h3>계약서와 분석 결과를 나란히 확인하세요.</h3><p>서류를 업로드한 뒤 목록에서 미리보기를 선택하세요.</p><button type="button" disabled={busy} onClick={() => chooseFile()}>계약서 올리기</button></div>}
      <p className="doc-security-note">원문은 현재 브라우저에서만 미리 표시됩니다. 분석 결과와 직접 대조하세요.</p>
    </aside>}
    <div className={embedded ? "doc-review-results" : undefined}>
    <div className="doc-main-grid">
      <section className="doc-card"><h2>서류 업로드</h2><div className="doc-upload-zone" onDragOver={(event) => event.preventDefault()} onDrop={(event) => { event.preventDefault(); uploadFiles(Array.from(event.dataTransfer.files)); }}><span className="doc-upload-icon" aria-hidden="true">＋</span><h3>계약서 또는 서류를 올려주세요</h3><p>항목을 선택하고 파일을 올리면 자동으로 체크돼요.</p>
        <select className="doc-upload-target" aria-label="업로드할 체크리스트 항목" value={uploadTarget}
          disabled={busy || loading} onChange={(event) => setUploadTarget(event.target.value)}>
          <option value="">항목 지정 없이 업로드</option>
          {uploadItems.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
        </select>
        <button type="button" onClick={() => chooseFile()} disabled={busy}>{busy ? "처리 중…" : "파일 선택"}</button><small>PDF, PNG, JPG · 파일당 최대 10MB</small></div><input ref={inputRef} onCancel={() => { targetIndexRef.current = null; }} type="file" accept={ACCEPT} multiple hidden onChange={(event) => { uploadFiles(Array.from(event.target.files)); event.target.value = ""; }} /><p className="doc-security-note">업로드 파일은 로그인한 사용자만 열 수 있어요. AI 분석을 누르면 해당 파일이 OpenAI API로 전송됩니다.</p><div className="doc-file-list"><h3>업로드된 파일 ({files.length})</h3>{loading ? <p>목록을 불러오는 중…</p> : files.length ? <ul>{files.map((file) => <li key={file.fileId}><DocumentFileIcon name={file.originalName} /><div><b>{file.originalName}</b><small>{formatSize(file.size)} · 서버 저장 완료</small></div><button type="button" onClick={() => openPreview(file)} aria-label={`${file.originalName} 미리보기`}>미리보기</button><button type="button" onClick={() => analyze(file)} disabled={busy} aria-label={`${file.originalName} AI 분석`}>분석</button><button type="button" disabled={busy} onClick={() => deleteFile(file)} aria-label={`${file.originalName} 삭제`}>삭제</button></li>)}</ul> : <p>아직 업로드한 파일이 없어요.</p>}</div></section>
      <StageChecklist group={overview.groups[activeStage]} busy={busy || loading} onCheck={changeCheck} />
    </div>
    <section className="doc-card doc-summary"><div className="doc-summary-head"><h2>AI 계약서 요약</h2>{analysis && <span>{analysisFile?.originalName} · 확인할 내용 {warnings.length}건</span>}</div>{analysis ? embedded ? <><AnalysisContent analysis={analysis} overview={overview} onPreview={() => analysisFile && openPreview(analysisFile)} /><button type="button" onClick={downloadResult}>분석 결과 다운로드</button></> : <><div className="doc-analysis-fields"><div><span>보증금</span><b>{analysis.deposit || "확인되지 않음"}</b></div><div><span>월세</span><b>{analysis.monthlyRent || "확인되지 않음"}</b></div><div><span>계약기간</span><b>{analysis.period || "확인되지 않음"}</b></div></div>{warnings.slice(0, 2).map((warning, index) => <p className="doc-warning" key={index}>{warning.message}</p>)}<button type="button" onClick={() => dialogRef.current?.showModal()}>전체 결과 보기</button></> : <><p>업로드한 서류를 선택해 실제 내용을 분석할 수 있어요. 계약서가 아니면 계약 항목이 비어 있을 수 있어요.</p>{files.map((file) => <button type="button" key={file.fileId} onClick={() => analyze(file)} disabled={busy}>{busy ? "분석 중…" : `${file.originalName} 분석하기`}</button>)}</>}<small>AI 분석은 참고용이며 법률 자문이 아니에요.</small></section>
    {embedded && children}
    </div></div>
    {sharing && <ShareDialog request={sharing} busy={busy} onApply={confirmSharing}
      onDismiss={() => setSharing(null)} />}
    <dialog ref={dialogRef} className="doc-dialog" aria-labelledby="doc-dialog-title" onClick={(event) => { if (event.target === dialogRef.current) dialogRef.current.close(); }}><div className="doc-dialog-body"><header><div><h2 id="doc-dialog-title">AI 상세 분석 결과</h2><p>{analysisFile?.originalName} · 분석 완료</p></div><button type="button" onClick={() => dialogRef.current?.close()} aria-label="분석 결과 닫기">닫기</button></header>{analysis && <AnalysisContent analysis={analysis} overview={overview} onPreview={() => openPreview(analysisFile)} />}<footer><button type="button" onClick={() => dialogRef.current?.close()}>체크리스트로 돌아가기</button><button type="button" onClick={downloadResult}>결과 다운로드</button><button type="button" onClick={() => dialogRef.current?.close()}>확인 완료</button></footer></div></dialog>
  </section>;
}

export default DocumentsPage;
