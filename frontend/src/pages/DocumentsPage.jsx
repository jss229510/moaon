// 서류 화면을 표시합니다.
import React, { useEffect, useRef, useState } from "react";
import { apiRequest } from "../utils/apiClient";
import PageHeader from "../components/PageHeader";
import DocumentFileIcon from "../components/DocumentFileIcon";
import { loadUserState, saveUserState } from "../utils/userStateSync";
import "./DocumentsPage.css";

const MAX_BYTES = 10 * 1024 * 1024;
const ACCEPT = ".pdf,.png,.jpg,.jpeg";
const ITEMS = [
  { name: "신분 확인 서류", detail: "주민등록증, 운전면허증, 여권 등" },
  { name: "주민등록등본", detail: "주소지 및 세대원 확인" },
  { name: "임대차계약서", detail: "보증금, 월세, 계약기간 및 특약사항 확인" },
  { name: "소득 증빙 서류", detail: "소득금액증명원 등" },
  { name: "통장 사본", detail: "지원금 수령 계좌 확인" },
];

function documentIndex(name) {
  if (/계약서|임대차|contract|lease/i.test(name)) return 2;
  if (/등본|주민등록표/.test(name)) return 1;
  if (/신분증|주민등록증|운전면허|여권|passport/i.test(name)) return 0;
  if (/소득|원천징수|급여|income/i.test(name)) return 3;
  if (/통장|계좌|bank/i.test(name)) return 4;
  return null;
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

function AnalysisContent({ analysis, checked, files, fileTypes, onPreview }) {
  const fields = [["보증금", analysis.deposit], ["월세", analysis.monthlyRent], ["계약기간", analysis.period]];
  const found = fields.filter(([, value]) => value).length;
  const warnings = Array.isArray(analysis.warnings) ? analysis.warnings : [];
  return <>
    <p className="doc-disclaimer">AI가 원본에서 읽은 내용입니다. 실제 계약 조건은 원본과 직접 대조해 주세요.</p>
    <div className="doc-analysis-fields">{fields.map(([label, value]) => <div key={label}><span>{label}</span><b>{value || "문서에서 확인되지 않음"}</b></div>)}</div>
    <div className="doc-analysis-columns">
      <section className="doc-analysis-box"><h3>계약 주요 항목</h3><div className="doc-donut" style={{ "--complete": `${found / fields.length * 100}%` }}><strong>{found}/{fields.length}</strong><small>확인된 항목</small></div><p>계약서에서 읽힌 금액과 기간만 표시합니다. 검토 점수는 산정하지 않습니다.</p></section>
      <section className="doc-analysis-box"><h3>체크리스트 준비 현황</h3><div className="doc-progress">{ITEMS.map((item, index) => <i key={item.name} className={checked[index] ? "done" : ""} />)}</div><p>{ITEMS.filter((_, index) => checked[index]).length}개 AI 분류 완료 · {ITEMS.length - ITEMS.filter((_, index) => checked[index]).length}개 미분류</p><ul>{ITEMS.map((item, index) => <li key={item.name}><span>{item.name}</span><b>{checked[index] ? "AI 분류 완료" : files.some((file) => (fileTypes[file.fileId] ?? documentIndex(file.originalName)) === index) ? "업로드됨 · 확인 전" : "미업로드"}</b></li>)}</ul></section>
    </div>
    <section className="doc-analysis-box"><h3>확인할 내용 {warnings.length}건</h3>{warnings.length ? <ul className="doc-warnings">{warnings.map((warning, index) => <li key={`${warning.message}-${index}`}><span>{warning.message}</span><small>원문: {warning.evidence}</small><button type="button" onClick={onPreview}>원본 보기</button></li>)}</ul> : <p>AI가 근거 문구와 함께 표시한 확인 사항이 없습니다. 중요한 조항은 원본에서 직접 확인해 주세요.</p>}</section>
    <p className="doc-disclaimer">AI 분석은 참고용이며 법률 자문이 아니에요.</p>
  </>;
}

function DocumentsPage({ onNotify, onPolicies, embedded = false, children }) {
  const [files, setFiles] = useState([]);
  const [verifiedFiles, setVerifiedFiles] = useState({});
  const [fileTypes, setFileTypes] = useState({});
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
          ? Object.fromEntries(Object.entries(saved._verifiedFiles).filter(([id, index]) => fileIds.has(id) && Number.isInteger(index) && index >= 0 && index < ITEMS.length))
          : {});
        setFileTypes(saved?._fileTypes && typeof saved._fileTypes === "object" ? saved._fileTypes : {});
      })
      .catch(() => { if (!cancelled) setError("서류 목록을 불러오지 못했어요. 로그인 상태와 서버 연결을 확인해 주세요."); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, []);

  const chooseFile = (index = null) => {
    targetIndexRef.current = index;
    inputRef.current?.click();
  };

  const uploadFiles = async (chosen) => {
    if (!chosen.length || busy) { targetIndexRef.current = null; return; }
    const rejected = chosen.map((file) => ({ name: file.name, reason: fileIsValid(file) })).find((item) => item.reason);
    if (rejected) { setError(`${rejected.name}: ${rejected.reason}`); targetIndexRef.current = null; return; }
    setError("");
    setBusy(true);
    try {
      const nextFileTypes = { ...fileTypes };
      for (const file of chosen) {
        const body = new FormData();
        body.append("file", file);
        const uploaded = await apiRequest("/api/my/contract-files", { method: "POST", body });
        setFiles((current) => [uploaded, ...current]);
        if (targetIndexRef.current !== null) nextFileTypes[uploaded.fileId] = targetIndexRef.current;
      }
      if (targetIndexRef.current !== null) {
        await saveUserState("documents", { _verifiedFiles: verifiedFiles, _fileTypes: nextFileTypes });
        setFileTypes(nextFileTypes);
      }
      onNotify?.("파일을 서버에 저장했어요. AI 분석이 끝나면 확인된 서류가 자동으로 반영돼요.");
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
      if (fileTypes[file.fileId] !== undefined) {
        const nextFileTypes = { ...fileTypes };
        delete nextFileTypes[file.fileId];
        setFileTypes(nextFileTypes);
      }
      await saveUserState("documents", { _verifiedFiles: nextVerifiedFiles, _fileTypes: fileTypes[file.fileId] !== undefined ? Object.fromEntries(Object.entries(fileTypes).filter(([id]) => id !== file.fileId)) : fileTypes });
      if (analysisFile?.fileId === file.fileId) { dialogRef.current?.close(); setAnalysis(null); setAnalysisFile(null); }
      onNotify?.("파일을 삭제했어요.");
    } catch { setError("파일을 삭제하지 못했어요."); }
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
      await saveUserState("documents", { _verifiedFiles: nextVerifiedFiles, _fileTypes: fileTypes });
      setVerifiedFiles(nextVerifiedFiles);
      setAnalysis(result);
      setAnalysisFile(file);
      if (embedded) openPreview(file);
      else dialogRef.current?.showModal();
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

  const checked = Object.fromEntries(Object.values(verifiedFiles).map((index) => [index, true]));
  const completed = ITEMS.filter((_, index) => checked[index]).length;
  const warnings = Array.isArray(analysis?.warnings) ? analysis.warnings : [];

  return <section className={`doc-page${embedded ? " is-embedded" : ""}`}>
    {!embedded && <PageHeader title="서류 검토" description="계약서와 신청 서류를 올려 AI 분석 결과와 준비 상태를 확인할 수 있어요.">
      <div className="doc-steps"><span className="current"><i>1</i>서류 업로드</span><span><i>2</i>체크리스트 확인</span><span><i>3</i>맞춤 정책 찾기</span></div>
    </PageHeader>}
    {error && <p className="doc-error" role="alert">{error}</p>}
    <div className={embedded ? "doc-review-workspace" : undefined}>
    {embedded && <aside className="doc-original-pane" aria-label="계약서 원문">
      <header><h2>계약서 원문</h2><span>{preview?.file.originalName || "서류를 선택해 주세요"}</span></header>
      {previewLoading ? <p className="doc-original-empty" role="status">원문을 불러오는 중…</p> : preview ? <div className="doc-original-viewer">{preview.type.startsWith("image/") ? <img src={preview.url} alt={`${preview.file.originalName} 원문`} /> : <iframe src={preview.url} title={`${preview.file.originalName} 원문`} />}</div> : <div className="doc-original-empty"><h3>계약서와 분석 결과를 나란히 확인하세요.</h3><p>서류를 업로드한 뒤 목록에서 미리보기를 선택하세요.</p><button type="button" disabled={busy} onClick={() => chooseFile()}>계약서 올리기</button></div>}
      <p className="doc-security-note">원문은 현재 브라우저에서만 미리 표시됩니다. 분석 결과와 직접 대조하세요.</p>
    </aside>}
    <div className={embedded ? "doc-review-results" : undefined}>
    <div className="doc-main-grid">
      <section className="doc-card"><h2>계약 서류 업로드</h2><div className="doc-upload-zone" onDragOver={(event) => event.preventDefault()} onDrop={(event) => { event.preventDefault(); uploadFiles(Array.from(event.dataTransfer.files)); }}><span className="doc-upload-icon" aria-hidden="true">＋</span><h3>계약서 또는 서류를 올려주세요</h3><p>파일을 업로드하면 목록에 표시해요. 분석을 완료하면 확인된 서류가 체크리스트에 자동 반영돼요.</p><button type="button" onClick={() => chooseFile()} disabled={busy}>{busy ? "처리 중…" : "파일 선택"}</button><small>PDF, PNG, JPG · 파일당 최대 10MB</small></div><input ref={inputRef} type="file" accept={ACCEPT} multiple hidden onChange={(event) => { uploadFiles(Array.from(event.target.files)); event.target.value = ""; }} /><p className="doc-security-note">업로드 파일은 로그인한 사용자만 열 수 있어요. AI 분석을 누르면 해당 파일이 OpenAI API로 전송됩니다.</p><div className="doc-file-list"><h3>업로드된 파일 ({files.length})</h3>{loading ? <p>목록을 불러오는 중…</p> : files.length ? <ul>{files.map((file) => <li key={file.fileId}><DocumentFileIcon name={file.originalName} /><div><b>{file.originalName}</b><small>{formatSize(file.size)} · 서버 저장 완료</small></div><button type="button" onClick={() => openPreview(file)} aria-label={`${file.originalName} 미리보기`}>미리보기</button><button type="button" onClick={() => analyze(file)} disabled={busy} aria-label={`${file.originalName} AI 분석`}>분석</button><button type="button" onClick={() => deleteFile(file)} aria-label={`${file.originalName} 삭제`}>삭제</button></li>)}</ul> : <p>아직 업로드한 파일이 없어요.</p>}</div></section>
      <section className="doc-card"><div className="doc-check-head"><h2>월세 계약 · 청년 지원 체크리스트</h2><span>{completed} / {ITEMS.length} AI 분류 완료</span></div><div className="doc-progress" aria-label={`${ITEMS.length}개 중 ${completed}개 AI 분류 완료`}>{ITEMS.map((item, index) => <i key={item.name} className={checked[index] ? "done" : ""} />)}</div><ul className="doc-check-items">{ITEMS.map((item, index) => <li key={item.name}><span className="doc-check-label"><b>{item.name}</b><small>{item.detail}</small></span><div>{checked[index] ? <em className="done">AI 분류 완료</em> : files.some((file) => (fileTypes[file.fileId] ?? documentIndex(file.originalName)) === index) ? <em className="pending">업로드됨 · 확인 전</em> : <em>미업로드</em>}<button type="button" onClick={() => chooseFile(index)} aria-label={`${item.name} 파일 업로드`}>업로드</button></div></li>)}</ul></section>
    </div>
    <section className="doc-card doc-summary"><div className="doc-summary-head"><h2>AI 계약서 요약</h2>{analysis && <span>{analysisFile?.originalName} · 확인할 내용 {warnings.length}건</span>}</div>{analysis ? embedded ? <><AnalysisContent analysis={analysis} checked={checked} files={files} fileTypes={fileTypes} onPreview={() => analysisFile && openPreview(analysisFile)} /><button type="button" onClick={downloadResult}>분석 결과 다운로드</button></> : <><div className="doc-analysis-fields"><div><span>보증금</span><b>{analysis.deposit || "확인되지 않음"}</b></div><div><span>월세</span><b>{analysis.monthlyRent || "확인되지 않음"}</b></div><div><span>계약기간</span><b>{analysis.period || "확인되지 않음"}</b></div></div>{warnings.slice(0, 2).map((warning, index) => <p className="doc-warning" key={index}>{warning.message}</p>)}<button type="button" onClick={() => dialogRef.current?.showModal()}>전체 결과 보기</button></> : <><p>업로드한 서류를 선택해 실제 내용을 분석할 수 있어요. 계약서가 아니면 계약 항목이 비어 있을 수 있어요.</p>{files.map((file) => <button type="button" key={file.fileId} onClick={() => analyze(file)} disabled={busy}>{busy ? "분석 중…" : `${file.originalName} 분석하기`}</button>)}</>}<small>AI 분석은 참고용이며 법률 자문이 아니에요.</small></section>
    {!embedded && <section className="doc-card doc-policy"><div><h2>조건에 맞는 정책 찾기</h2><p>신청 가능한 정책과 필요 서류는 공식 공고에서 확인해 주세요.</p><span>청년 월세 지원　 LH·SH 청약</span></div><button type="button" onClick={onPolicies}>정책 자세히 보기</button></section>}
    {embedded && children}
    </div></div>
    <dialog ref={dialogRef} className="doc-dialog" aria-labelledby="doc-dialog-title" onClick={(event) => { if (event.target === dialogRef.current) dialogRef.current.close(); }}><div className="doc-dialog-body"><header><div><h2 id="doc-dialog-title">AI 상세 분석 결과</h2><p>{analysisFile?.originalName} · 분석 완료</p></div><button type="button" onClick={() => dialogRef.current?.close()} aria-label="분석 결과 닫기">닫기</button></header>{analysis && <AnalysisContent analysis={analysis} checked={checked} files={files} fileTypes={fileTypes} onPreview={() => openPreview(analysisFile)} />}<footer><button type="button" onClick={() => dialogRef.current?.close()}>체크리스트로 돌아가기</button><button type="button" onClick={downloadResult}>결과 다운로드</button><button type="button" onClick={() => dialogRef.current?.close()}>확인 완료</button></footer></div></dialog>
  </section>;
}

export default DocumentsPage;
