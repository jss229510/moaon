// 서류 화면을 표시합니다.
import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { FiChevronDown, FiFileText, FiLock, FiShield, FiUploadCloud } from "react-icons/fi";
import Skeleton, { SkeletonText } from "../components/Skeleton";
import { apiRequest } from "../utils/apiClient";
import { loadUserState, saveUserState } from "../utils/userStateSync";
import "./DocumentsPage.css";
import DocumentReviewModal from "../features/contracts/DocumentReviewModal";
import DocumentRiskPanel, { useUploadAnalysis } from "../features/contracts/DocumentRiskPanel";
import ContractChatReport from "../features/contracts/ContractChatReport";
import { savedSummary } from "../features/contracts/savedLeaseAnalysis";
import { chatFilesPath, checklistChoices } from "../features/contracts/documentReview";
import { ArchiveTools } from "../features/contracts/ArchiveTools";

const MAX_BYTES = 10 * 1024 * 1024;
const ACCEPT = ".pdf,.png,.jpg,.jpeg";
import { applySharing, changePreparation, restoreChecks, reviewForFile, sharingCandidate, summarizeStages } from "./documentStages";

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
        <p>{target.id === "fixedDate" ? "계약서만 연결합니다. 확정일자 부여 내역을 확인한 뒤 직접 체크하세요." : "두 항목 모두 같은 임대인의 신분을 확인하는 경우에만 선택하세요."}</p>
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

const statusNames = {
  VERIFIED: "서류 확인 완료", MANUAL: "직접 체크", NEEDS_REVIEW: "확인 필요", EMPTY: "미준비",
};

function CheckRow({ item, busy, onCheck, onRegister, onView, expanded, onExpand, panelId }) {
  const { id, name, parts, checked, status, file, count, mismatch } = item;
  const verified = status === "VERIFIED";
  const ready = parts?.filter(part => part.checked).length;
  const partial = ready === 1;
  const box = useRef(null);
  useEffect(() => { box.current.indeterminate = partial; }, [partial]);
  const detail = parts ? `${ready}/2 준비`
    : mismatch ? "분류 불일치 · 파일 연결을 확인하세요"
    : id === "fixedDate" ? "부여 내역을 직접 확인하세요"
    : count > 0 ? `파일 ${count}개` : "";
  const action = parts ? (expanded ? "접기" : "확인") : file ? "보기" : "등록";
  return <div className="doc-check-row" data-status={status}>
    <label className="doc-check-label">
      <input ref={box} type="checkbox" checked={checked} disabled={busy || verified}
        aria-label={name} title={verified ? "일치하는 서류가 연결되어 있어요." : "직접 체크"}
        onChange={event => onCheck(id, event.target.checked, parts)} />
      <span><b>{name}</b>{detail && <small>{detail}</small>}</span>
    </label>
    {status ? <em className="doc-badge">{statusNames[status]}</em> : <SkeletonText width="4em" />}
    <button type="button" disabled={busy} aria-label={name + " " + action}
      aria-expanded={expanded} aria-controls={panelId}
      onClick={parts ? onExpand : file ? () => onView(file) : () => onRegister(id)}>{action}</button>
  </div>;
}

function TaxChecklist({ item, ...actions }) {
  const { parts, legacyCount } = item;
  const [open, setOpen] = useState(false);
  const panelId = React.useId();
  const missing = parts.filter(part => !part.checked);
  useEffect(() => {
    if (item.status === "NEEDS_REVIEW" || legacyCount) setOpen(true);
  }, [item.status, legacyCount]);
  return <li className="doc-tax">
    <CheckRow item={item} {...actions} expanded={open} onExpand={() => setOpen(!open)} panelId={panelId} />
    <div id={panelId} hidden={!open} className="doc-tax-parts">
      {parts.map(part => <CheckRow key={part.id} item={part} {...actions} />)}
      {missing.length === 1 && <p role="status">{missing[0].name} 준비 여부를 확인해 주세요.</p>}
      {legacyCount > 0 && <p>기존 파일 {legacyCount}개는 국세와 지방세 구분이 없어요. 내용을 확인한 뒤 직접 체크해 주세요.</p>}
    </div>
  </li>;
}

function StageChecklist({ group, loading, failed, onRetry, ...actions }) {
  const { title, items, completed, optional } = group;
  const percent = Math.round(100 * completed / items.length);
  const [collapsed, setCollapsed] = useState({});
  const expanded = !collapsed[group.step];
  const panelId = React.useId();
  return (
    <section className="doc-card doc-stages">
      <h2>
        <button type="button" className="doc-check-head" aria-expanded={expanded} aria-controls={panelId}
          aria-label={title + (expanded ? " 체크리스트 접기" : " 체크리스트 펼치기")}
          onClick={() => setCollapsed(current => ({ ...current, [group.step]: !current[group.step] }))}>
          {title}
          <span role="status">{optional && "선택 "}{failed ? "조회 실패" : loading ? <SkeletonText width="4em" /> : `${completed} / ${items.length} 준비 · ${percent}%`}</span>
          <FiChevronDown aria-hidden="true" />
        </button>
      </h2>
      <div className="doc-progress" role="progressbar" aria-label={title + " 준비율"}
        aria-valuenow={loading || failed ? undefined : completed} aria-valuemin={0} aria-valuemax={items.length}>
        <div key={title} style={{ transform: `scaleX(${completed / items.length})` }} />
      </div>
      {failed && <p role="alert">준비 현황을 불러오지 못했어요. <button type="button" onClick={onRetry}>다시 조회</button></p>}
      <div id={panelId} hidden={!expanded} className="doc-check-body">
        {!failed && <ul className="doc-check-items">
          {items.map(item => item.parts
            ? <TaxChecklist key={item.id} item={item} {...actions} />
            : <li key={item.id}><CheckRow item={item} {...actions} /></li>)}
        </ul>}
        <p>파일 없이도 직접 체크할 수 있어요. ‘서류 확인 완료’는 서류 종류가 일치한다는 뜻이에요. AI 위험 분석 결과는 별도로 확인하세요.</p>
      </div>
    </section>
  );
}

function fileIsValid(file) {
  if (!/\.(pdf|png|jpe?g)$/i.test(file.name)) return "PDF, PNG, JPG 파일만 올릴 수 있어요.";
  if (!file.size || file.size > MAX_BYTES) return "파일당 최대 10MB까지 올릴 수 있어요.";
  return "";
}

function AnalysisContent({ analysis, overview, onPreview, compact = false }) {
  const fields = [["보증금", analysis.deposit], ["월세", analysis.monthlyRent], ["계약기간", analysis.period]]
    .filter(([label]) => !analysis.excludedFields?.includes(label));
  const found = fields.filter(([, value]) => value).length;
  const warnings = Array.isArray(analysis.warnings) ? analysis.warnings : [];
  return <>
    <p className="doc-disclaimer">AI가 마스킹 열람본에서 읽은 내용입니다. 실제 계약 조건은 원본과 직접 대조해 주세요.</p>
    {analysis.revision && <section className="doc-analysis-box"><h3>수정 요청 검토 · {analysis.revision}</h3>
      <p>{analysis.revisionEvidence || "수정본에서 근거를 찾지 못했어요. 직접 확인해 주세요."}</p>
    </section>}
    <div className="doc-analysis-fields">{fields.map(([label, value]) => <div key={label}><span>{label}</span><b>{value || "문서에서 확인되지 않음"}</b></div>)}</div>
    {!compact && <div className="doc-analysis-columns">
      {fields.length > 0 && <section className="doc-analysis-box"><h3>계약 주요 항목</h3><div className="doc-donut" style={{ "--complete": `${found / fields.length * 100}%` }}><strong>{found}/{fields.length}</strong><small>확인된 항목</small></div><p>계약서에서 읽힌 금액과 기간만 표시합니다. 검토 점수는 산정하지 않습니다.</p></section>}
      <section className="doc-analysis-box">
        <h3>단계별 서류 준비 현황</h3>
        <ul>{overview.groups.map(({ title, items, completed, optional }) => (
          <li key={title}><span>{title}{optional && " (선택)"}</span><b>{completed} / {items.length}</b></li>
        ))}</ul>
      </section>
    </div>}
    <section className="doc-analysis-box"><h3>확인할 내용 {warnings.length}건</h3>{warnings.length ? <ul className="doc-warnings">{warnings.map((warning, index) => <li key={`${warning.message}-${index}`}><span>{warning.message}</span><small>원문: {warning.evidence}</small><button type="button" onClick={onPreview}>열람본 보기</button></li>)}</ul> : <p>AI가 근거 문구와 함께 표시한 확인 사항이 없습니다. 중요한 조항은 원본에서 직접 확인해 주세요.</p>}</section>
    <p className="doc-disclaimer">AI 분석은 참고용이며 법률 자문이 아니에요.</p>
  </>;
}

function DocumentsPage({ onNotify, embedded = false, children, agentRequest, documentPoint, onDocumentPoint, contractChat }) {
  const chat = embedded ? contractChat : null;
  const [activeStage, setActiveStage] = useState(documentPoint?.stage ?? (agentRequest?.document === "lease" ? 1 : 0));
  const [queue, setQueue] = useState([]);
  const [files, setFiles] = useState([]);
  const [policies, setPolicies] = useState([]);
  const [fileTypes, setFileTypes] = useState({});
  const [checks, setChecks] = useState({});
  const [snapshot, setSnapshot] = useState(null);
  const [statusFailed, setStatusFailed] = useState(false);
  const [statusLoading, setStatusLoading] = useState(true);
  const [retry, setRetry] = useState(0);
  const [sharing, setSharing] = useState(null);
  const uploadRisk = useUploadAnalysis({ setFiles, chat, blocked: queue.length > 0 || Boolean(sharing), request: agentRequest });

  const [loading, setLoading] = useState(true);
  const [initialFailed, setInitialFailed] = useState(false);
  const [reload, setReload] = useState(0);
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
  const previewPane = useRef(null);
  useEffect(() => {
    if (preview && window.matchMedia("(max-width: 760px), (max-width: 980px) and (max-height: 760px)").matches) {
      previewPane.current?.scrollIntoView({ block: "nearest" });
    }
  }, [preview]);
  const targetIndexRef = useRef(null);
  const dialogRef = useRef(null);
  const initialPoint = useRef(documentPoint);
  const showClassification = useRef(false);
  const reviewVersion = useRef(0);
  const remember = (changes) => onDocumentPoint?.({ stage: activeStage, target: "", ...changes });

  useEffect(() => {
    let cancelled = false;
    Promise.all([apiRequest("/api/my/contract-files"), loadUserState("documents"), apiRequest("/api/my/contract-files/checklist")])
      .then(([storedFiles, saved, rules]) => {
        if (cancelled) return;
        setFiles(Array.isArray(storedFiles) ? storedFiles : []);
        const fileIds = new Set(Array.isArray(storedFiles) ? storedFiles.map((file) => String(file.fileId)) : []);
        setPolicies(rules);
        // 예전 숫자 분류는 사용 목적만 복원한다. 판독 완료 여부는 서버에서 받는다.
        const legacy = Object.fromEntries(Object.entries(saved?._verifiedFiles ?? {})
          .filter(([id, index]) => fileIds.has(id) && Number.isInteger(index) && index >= 0 && index <= 4));
        setFileTypes({ ...legacy, ...saved?._fileTypes });
        setChecks(restoreChecks(saved?._checks));
      })
      .catch(() => { if (!cancelled) setInitialFailed(true); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [reload]);

  // 진입할 때는 파일 목록과 체크리스트만 읽는다. 이전 요약은 대화를 열었을 때만 복원한다.
  useEffect(() => {
    const point = initialPoint.current;
    if (!chat?.isOpen || !point?.analysis || reviewVersion.current || analysis || loading) return;
    const file = files.find(item => item.fileId === point.fileId);
    if (!file || !reviewForFile(file, fileTypes[file.fileId], policies).canAnalyze) return;
    const controller = new AbortController();
    savedSummary(file.fileId, controller.signal, agentRequest?.excluded_topics ?? [], file.risk?.summary).then(result => {
      if (controller.signal.aborted || reviewVersion.current) return;
      setAnalysisFile(file);
      setAnalysis(result);
    }).catch(() => {
      if (!controller.signal.aborted && !reviewVersion.current) setError("저장된 분석 결과를 다시 열지 못했어요.");
    });
    return () => controller.abort();
  }, [chat?.isOpen, loading, files, fileTypes, policies, analysis]);

  const saveDocuments = (changes) => saveUserState("documents", {
    _fileTypes: fileTypes, _checks: checks, ...changes,
  });

  // 대화를 열 때만 추가 조회한다. 닫는 순간의 재조회로 직접 체크를 막지 않는다.
  useEffect(() => {
    if (chat?.isOpen) setRetry(n => n + 1);
  }, [chat?.isOpen]);

  useEffect(() => {
    if (loading || initialFailed) return;
    const controller = new AbortController();
    setStatusLoading(true);
    setStatusFailed(false);
    const base = chat?.isOpen ? chatFilesPath : "/api/my/contract-files";
    apiRequest(base + "/checklist-status", { signal: controller.signal, cache: "no-store" })
      .then(result => {
        if (!result?.items || !result?.taxParts) throw new Error("서류 준비 상태 누락");
        if (!controller.signal.aborted) setSnapshot(result);
      })
      .catch(() => {
        if (!controller.signal.aborted) { setStatusFailed(true); setSnapshot(null); }
      })
      .finally(() => { if (!controller.signal.aborted) setStatusLoading(false); });
    return () => controller.abort();
  }, [loading, initialFailed, files, fileTypes, checks, retry]);

  const offerSharing = (id, fileIds = []) => {
    const policy = policies.find(rule => rule.itemId === String(id));
    const candidate = sharingCandidate(overview.groups, id, fileIds);
    if (!policy?.shareTargets?.includes(String(candidate?.target.id))) return;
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

  const changeCheck = async (id, checked, parts) => {
    const next = changePreparation(checks, id, checked, parts);
    setBusy(true);
    setError("");
    try {
      await saveDocuments({ _checks: next });
      setChecks(next);
      if (checked) offerSharing(id);
    } catch {
      setError("체크 상태를 저장하지 못했어요. 다시 시도해 주세요.");
    } finally {
      setBusy(false);
    }
  };

  const chooseFile = (index = null) => {
    targetIndexRef.current = index;
    inputRef.current?.click();
  };

  const uploadFiles = (chosen) => {
    const target = targetIndexRef.current;
    targetIndexRef.current = null;
    if (!chosen.length || busy || loading || queue.length) return;
    const rejected = chosen.find(fileIsValid);
    if (rejected) { setError(fileIsValid(rejected)); return; }
    uploadRisk.clear();
    setError("");
    setQueue(chosen.map(file => ({ file, target, key: crypto.randomUUID() })));
  };

  const refresh = async () => {
    const [stored, saved] = await Promise.all([apiRequest("/api/my/contract-files"),loadUserState("documents")]);
    setFiles(stored);
    setFileTypes(saved?._fileTypes ?? {});
    setChecks(restoreChecks(saved?._checks));
  };

  const onSaved = async (stored, kind, purpose) => {
    showClassification.current = Boolean(chat && !kind);
    const target = allItems.find(item => String(item.id) === stored.progress.itemId)?.id ?? queue[0].target;
    setFiles(list => [stored, ...list]);
    if (target != null) {
      setFileTypes(current => ({ ...current, [stored.fileId]: target }));
      if (queue.length === 1 && reviewForFile(stored,target,policies).verified === target)
        offerSharing(target,[stored.fileId]);
    } else if (purpose != null) {
      // 용도가 여러 개인 서류만 기존 파일 연결 API로 저장하고 다음 서류로 넘어간다.
      await linkFile(stored, purpose);
    }
    setQueue(list => list.slice(1));
    uploadRisk.enqueue(stored, kind);
    onNotify?.("확인한 마스킹본을 저장했어요.");
  };

  // 여러 파일 등록과 공유 여부 확인이 모두 끝난 뒤 대화창을 한 번 연다.
  useEffect(() => {
    if (!showClassification.current || queue.length || sharing || !chat) return;
    showClassification.current = false;
    if (!uploadRisk.batch) chat.show("files");
  }, [queue.length, sharing, chat, uploadRisk.batch]);

  const linkFile = async (file, target) => {
    const choices = checklistChoices(file.progress.documentTypeCode, allItems, policies);
    if (!choices.some(item => item.id === target)) return;
    const next = { ...fileTypes, [file.fileId]: target };
    setBusy(true);
    setError("");
    try {
      await saveDocuments({ _fileTypes: next });
      uploadRisk.forget(file.fileId);
      setFileTypes(next);
      if (analysisFile?.fileId === file.fileId) { setAnalysis(null); setAnalysisFile(null); }
      const stored = await apiRequest("/api/my/contract-files");
      setFiles(stored);
      if (queue.length <= 1 && reviewForFile(file,target,policies).verified === target) offerSharing(target, [file.fileId]);
    } catch {
      setError("서류는 저장돼 있어요. ‘내 서류’의 검토 내역에서 체크리스트 연결을 다시 확인해 주세요.");
    } finally { setBusy(false); }
  };

  const openPreview = async (file, track = true) => {
    if (track) reviewVersion.current += 1;
    const recordOpenedFile = () => {
      if (!track) return;
      remember({ fileId: file.fileId, analysis: analysisFile?.fileId === file.fileId });
      if (analysisFile?.fileId !== file.fileId) { setAnalysis(null); setAnalysisFile(null); }
    };
    const request = ++previewRequest.current;
    setPreviewLoading(true);
    setError("");
    try {
      const blob = await apiRequest(`/api/my/contract-files/${encodeURIComponent(file.fileId)}`, { responseType: "blob" });
      if (request !== previewRequest.current) return;
      if (!["application/pdf", "image/png", "image/jpeg"].includes(blob.type.split(";")[0])) throw new Error("이 파일 형식은 화면에서 미리 볼 수 없습니다.");
      setPreview({ url: URL.createObjectURL(blob), type: blob.type, file });
      recordOpenedFile();
      return true;
    } catch (failure) {
      if (request === previewRequest.current) setError(failure.message || "마스킹 열람본을 열지 못했어요.");
    } finally {
      if (request === previewRequest.current) setPreviewLoading(false);
    }
  };

  const deleteFile = async (file) => {
    if (!window.confirm("저장한 마스킹본과 검토 기록을 삭제할까요?")) return;
    setBusy(true);
    setError("");
    try {
      await apiRequest(`/api/my/contract-files/${encodeURIComponent(file.fileId)}`, { method: "DELETE" });
      uploadRisk.forget(file.fileId);
      setFiles((current) => current.filter((item) => item.fileId !== file.fileId));
      previewRequest.current += 1;
      setPreviewLoading(false);
      if (preview?.file.fileId === file.fileId) setPreview(null);
      const nextFileTypes = { ...fileTypes };
      delete nextFileTypes[file.fileId];
      setFileTypes(nextFileTypes);

      if (analysisFile?.fileId === file.fileId) { dialogRef.current?.close(); setAnalysis(null); setAnalysisFile(null); }
      onNotify?.("파일을 삭제했어요.");
    } catch (e) { setError(e.message || "파일을 삭제하지 못했어요."); }
    finally { setBusy(false); }
  };

  const analyze = async (file, saved = false) => {
    const prompt = file.previousDocumentId
      ? "수정본의 마스킹 PDF, 두 계약의 확정된 추출값과 수정 요청 메모를 OpenAI에 전송해 비교할까요?"
      : "마스킹 열람본을 OpenAI에 전송해 요약할까요?";
    if (busy || (activeStage !== 1 && !(chat && saved)) || !reviews[file.fileId].canAnalyze || (!saved && !window.confirm(prompt))) return;
    const version = ++reviewVersion.current;
    const activePreview = ++previewRequest.current;
    setPreviewLoading(false);
    setBusy(true);
    setError("");
    const status = analysisStatus => setFiles(current => current.map(item => item.fileId === file.fileId
      ? { ...item, progress: { ...item.progress, analysisStatus } } : item));
    if (!saved) status("PROCESSING");
    try {
      const itemId = file.progress.itemId;
      const result = saved ? await savedSummary(file.fileId, undefined, agentRequest?.excluded_topics ?? [], file.risk?.summary) : await apiRequest(`/api/my/contract-files/${encodeURIComponent(file.fileId)}/analyze?itemId=${encodeURIComponent(itemId)}`, { method: "POST", ...(agentRequest?.text && { body: JSON.stringify({ userRequest: agentRequest.text, excludedTopics: agentRequest.excluded_topics ?? [] }) }) });
      let refreshFailed = false;
      if (!saved) {
        status("COMPLETED");
        try { await refresh(); }
        catch { refreshFailed = true; }
      }
      if (version !== reviewVersion.current || activePreview !== previewRequest.current) return;
      if (embedded && !chat?.isOpen) await openPreview(file, false);
      if (version !== reviewVersion.current) return;
      setAnalysis(result);
      setAnalysisFile(file);
      remember({ fileId: file.fileId, analysis: true });
      if (refreshFailed) setError("계약서 분석은 완료했어요. 서류 목록은 다시 열어 최신 상태를 확인해 주세요.");
      if (chat) chat.show("summary");
      else if (!embedded) dialogRef.current?.showModal();
    } catch (failure) {
      if (!saved) status(file.progress.analysisStatus === "COMPLETED" ? "COMPLETED" : "FAILED");
      if (version === reviewVersion.current) setError(failure.message || "계약서를 분석하지 못했어요.");
    } finally { setBusy(false); }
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

  const reviews = Object.fromEntries(files.map(file =>
    [file.fileId, reviewForFile(file, fileTypes[file.fileId], policies)]));
  const overview = summarizeStages(files, fileTypes, reviews, snapshot);
  const pending = loading || statusLoading;
  const allItems = overview.groups.flatMap(group => group.items.flatMap(item => item.parts ?? [item])
    .map(item => ({ ...item, step: group.step })));

  const warnings = Array.isArray(analysis?.warnings) ? analysis.warnings : [];
  const previewFromChat = file => {
    chat.close();
    openPreview(file);
  };

  const readiness = chat && createPortal(<>
    {error && <p className="agent-reply" role="alert">{error}</p>}
    <ContractChatReport overview={overview} activeStage={activeStage} files={files} reviews={reviews}
      failed={initialFailed || statusFailed} pending={pending} busy={busy} lastFile={documentPoint?.fileId}
      onRetry={() => {
        if (initialFailed) { setLoading(true); setInitialFailed(false); setReload(n => n + 1); }
        else setRetry(n => n + 1);
      }}
      onSavedSummary={file => analyze(file, true)} onPreview={previewFromChat} />
  </>, chat.progress);

  if (initialFailed) return <section className="doc-page">
    {readiness}
    <p className="doc-error" role="alert">서류 목록을 불러오지 못했어요. 로그인 상태와 서버 연결을 확인해 주세요.
      <button type="button" onClick={() => { setLoading(true); setInitialFailed(false); setReload(n => n + 1); }}>다시 조회</button>
    </p>
  </section>;

  const upload = <>
    <div className="doc-upload-zone" onDragOver={event => event.preventDefault()}
      onDrop={event => { event.preventDefault(); uploadFiles(Array.from(event.dataTransfer.files)); }}>
      <div className="doc-drop-label">
        <FiUploadCloud aria-hidden="true" />
        <div><h2>서류 업로드</h2><small>여기에 파일을 끌어다 놓으세요</small></div>
      </div>
      <button type="button" onClick={() => chooseFile()} disabled={busy || loading}>{busy ? "처리 중…" : "파일 선택"}</button>
    </div>
    <p className="doc-security-note">
      <span>PDF, PNG, JPG · 파일당 최대 10MB</span>
      <span><FiLock aria-hidden="true" /> 확인한 마스킹 PDF와 추출 정보만 보관해요.</span>
    </p>
  </>;

  const fileTools = (file, running) => {
    const target = fileTypes[file.fileId];
    const review = reviews[file.fileId];
    const choices = file.progress.classificationStatus === "COMPLETED"
      ? checklistChoices(file.progress.documentTypeCode, allItems, policies) : [];
    const needsLink = target == null || review.verified === "mismatch";
    const locked = busy || running || uploadRisk.pending(file.fileId);
    const hasSummary = file.risk?.summary ?? (file.progress.analysisStatus === "COMPLETED");
    return <>
      <div className="library-actions">
        {activeStage === 1 && review.canAnalyze && <>
          <button type="button" onClick={() => analyze(file)} disabled={locked}>{file.previousDocumentId ? "AI 수정본 비교" : "계약서 요약"}</button>
          {hasSummary && <button type="button" onClick={() => analyze(file,true)} disabled={locked}>저장한 요약 보기</button>}
        </>}
        <button type="button" className="library-delete" disabled={locked} onClick={() => deleteFile(file)} aria-label={`${file.originalName} 삭제`}>삭제</button>
      </div>
      <ArchiveTools file={file} files={files} refresh={refresh} onAnalyze={uploadRisk.enqueue} onPreview={openPreview}
        canReview={file.progress.documentTypeCode !== "LEASE_CONTRACT" || activeStage === 1}>
        <div className="doc-file-progress">
          {choices.length > 1 && !Array.isArray(target) && <label>서류 사용 목적
            <select aria-label={`${file.originalName} 사용 목적`} disabled={locked} value={needsLink ? "" : target}
              onChange={event => linkFile(file, choices.find(item => String(item.id) === event.target.value)?.id)}>
              <option value="" disabled>사용 목적 선택</option>
              {choices.map(item => <option key={item.id} value={item.id}>{item.step} · {item.name}</option>)}
            </select>
          </label>}
          {needsLink && choices.length === 1 && <button type="button" disabled={locked}
            onClick={() => linkFile(file, choices[0].id)}>{choices[0].name}에 연결</button>}
          {review.verified === "mismatch" && <p role="alert">서류 분류와 연결한 항목이 달라요.</p>}
          {!embedded && <span role="status">OCR {review.ocr} · 분류 {review.classification} · 상세 분석 {review.analysis}</span>}
        </div>
      </ArchiveTools>
    </>;
  };

  const stageNavigation = (
    <div className="doc-stage-overview">
      <div className="doc-total" role="status">
        <strong>전체 준비율 <small>선택 항목 포함</small></strong>
        <span>{statusFailed ? "조회 실패" : pending ? <SkeletonText width="7em" /> : <>{overview.completed} / {overview.total}개
          <b>{Math.round(100 * overview.completed / overview.total)}%</b></>}</span>
      </div>
      <nav className="doc-steps" aria-label="계약 단계별 서류">
        {overview.groups.map(({ step, completed, items }, index) => (
          <button key={step} type="button" aria-current={activeStage === index ? "step" : undefined}
            disabled={busy} onClick={() => { reviewVersion.current++; previewRequest.current++; setPreview(null); setPreviewLoading(false); remember({ stage: index, target: "" }); setActiveStage(index); setAnalysis(null); setAnalysisFile(null); }}>
            <i aria-hidden="true">{completed === items.length ? "✓" : index + 1}</i>
            {step}
            <small>{statusFailed ? "—" : pending ? <SkeletonText width="2.5em" /> : `${completed} / ${items.length}`}</small>
            <span className="doc-step-meter" aria-hidden="true">
              <span style={{ transform: `scaleX(${completed / items.length})` }} />
            </span>
          </button>
        ))}
      </nav>
    </div>
  );

  return <section className={`doc-page ${embedded ? "is-embedded" : "is-standalone"}`} aria-label="서류 검토">
    {readiness}
    {chat && analysis && analysisFile && files.some(file => file.fileId === analysisFile.fileId) && createPortal(
      <section className="agent-reply contract-report" aria-label="계약서 분석 결과">
        <h3>계약서 분석 결과</h3>
        <b>{analysisFile.originalName}</b>
        <p>임대차계약서 · 분석이 완료된 서류입니다.</p>
        {analysis.summary && <p>{analysis.summary}</p>}
        <AnalysisContent analysis={analysis} overview={overview} compact onPreview={() => previewFromChat(analysisFile)} />
        <button type="button" className="agent-action" onClick={() => previewFromChat(analysisFile)}>마스킹 열람본 보기</button>
        <button type="button" className="agent-action" onClick={downloadResult}>분석 결과 다운로드</button>
      </section>, chat.summary)}
    {agentRequest?.text && <p className="journey-meta">검토 요청 · {agentRequest.text}</p>}
    {stageNavigation}
    {error && <p className="doc-error" role="alert">{error}</p>}
    <div className="doc-review-workspace">
    <div className="doc-review-source">
      <aside ref={previewPane} className="doc-original-pane" aria-label="마스킹 열람본">
        <header><h2>마스킹 열람본</h2>{preview && <span>{preview.file.originalName}</span>}</header>
        {previewLoading ? (
          <div className="doc-original-viewer"><Skeleton variant="fill" label="원문을 불러오는 중" /></div>
        ) : preview ? (
          <div className="doc-original-viewer">
            {preview.type.startsWith("image/")
              ? <img src={preview.url} alt={`${preview.file.originalName} 원문`} />
              : <iframe src={preview.url} title={`${preview.file.originalName} 원문`} />}
          </div>
        ) : (
          <div className="doc-original-empty">
            <FiFileText aria-hidden="true" />
            <h3>선택한 서류가 여기에 표시돼요</h3>
            <p>저장한 파일의 ‘미리보기’를 눌러 열람하세요.
              {chat && <><br />준비 현황과 분석 결과는 ‘마루와 대화’에서 확인할 수 있어요.</>}
            </p>
          </div>
        )}
        {preview && <p className="doc-security-note"><FiShield aria-hidden="true" /> 개인정보를 가린 참고용 열람본입니다. 실제 조건은 보유한 원본과 대조하세요.</p>}
      </aside>
      <section className="doc-upload-dock">{upload}</section>
    </div>
    <div className="doc-review-results">
    {uploadRisk.panel}
    <div className="doc-main-grid">
      <input ref={inputRef} onCancel={() => { targetIndexRef.current = null; }} type="file" accept={ACCEPT} multiple hidden
        onChange={event => { uploadFiles(Array.from(event.target.files)); event.target.value = ""; }} />
      <section className="doc-card">
        {loading ? <Skeleton variant="file" label="목록을 불러오는 중" /> :
          <DocumentRiskPanel key={activeStage + (uploadRisk.batch ?? "")} stage={activeStage} files={files} chat={chat}
            requested={agentRequest?.document} reviewRequest={agentRequest} busy={busy || queue.length > 0 || uploadRisk.running}
            onRegister={chooseFile} onView={openPreview} onChange={uploadRisk.updateRisk} renderTools={fileTools} />}
      </section>
      <StageChecklist group={overview.groups[activeStage]} busy={busy || pending} loading={pending}
        failed={statusFailed} onRetry={() => setRetry(n => n + 1)} onCheck={changeCheck}
        onView={openPreview} onRegister={chooseFile} />
    </div>
    {!embedded && <section className="doc-card doc-summary">
      <div className="doc-summary-head"><h2>서류 검토</h2>
        {analysis && <span>{analysisFile?.originalName} · 확인할 내용 {warnings.length}건</span>}
      </div>
      {analysis ? <>
          <div className="doc-analysis-fields">
            <div><span>보증금</span><b>{analysis.deposit || "확인되지 않음"}</b></div>
            <div><span>월세</span><b>{analysis.monthlyRent || "확인되지 않음"}</b></div>
            <div><span>계약기간</span><b>{analysis.period || "확인되지 않음"}</b></div>
          </div>
          {warnings.slice(0, 2).map((warning, index) => <p className="doc-warning" key={index}>{warning.message}</p>)}
          <button type="button" onClick={() => dialogRef.current?.showModal()}>전체 결과 보기</button>
      </> : <p>계약 체결 단계에서 임대차계약서의 분류가 확인되면 요약을 요청할 수 있어요.
        계약 후와 맞춤정책 서류는 문자 인식과 항목 대조만 진행해요.</p>}
    </section>}
    {embedded && children}
    </div></div>
    {queue.length > 0 && <DocumentReviewModal key={queue[0].key} file={queue[0].file} itemId={queue[0].target}
      items={allItems} policies={policies}
      onClose={() => setQueue(list => list.slice(1))} onSaved={onSaved} />}
    {sharing && <ShareDialog request={sharing} busy={busy} onApply={confirmSharing}
      onDismiss={() => setSharing(null)} />}
    {!embedded && <dialog ref={dialogRef} className="doc-dialog" aria-labelledby="doc-dialog-title" onClick={(event) => { if (event.target === dialogRef.current) dialogRef.current.close(); }}><div className="doc-dialog-body"><header><div><h2 id="doc-dialog-title">AI 상세 분석 결과</h2><p>{analysisFile?.originalName} · 분석 완료</p></div><button type="button" onClick={() => dialogRef.current?.close()} aria-label="분석 결과 닫기">닫기</button></header>{analysis && <AnalysisContent analysis={analysis} overview={overview} onPreview={() => { dialogRef.current?.close(); openPreview(analysisFile); }} />}<footer><button type="button" onClick={() => dialogRef.current?.close()}>체크리스트로 돌아가기</button><button type="button" onClick={downloadResult}>결과 다운로드</button><button type="button" onClick={() => dialogRef.current?.close()}>확인 완료</button></footer></div></dialog>}
  </section>;
}

export default DocumentsPage;
