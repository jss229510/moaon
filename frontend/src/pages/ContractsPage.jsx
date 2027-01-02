// 계약서 화면을 표시합니다.
import React, { useEffect, useMemo, useState } from "react";
import Skeleton from "../components/Skeleton";
import { FaExclamationTriangle, FaFileAlt, FaPlus, FaTimes } from "react-icons/fa";
import ContractRow from "../features/contracts/ContractRow";
import "../features/contracts/contract-row.css";
import { useContracts } from "../hooks/useContracts";
import { ContractArchive } from "../features/contracts/ArchiveTools";
import DocumentReviewModal from "../features/contracts/DocumentReviewModal";
import { useUploadAnalysis } from "../features/contracts/DocumentRiskPanel";
import { apiRequest } from "../utils/apiClient";
import { filesPath } from "../features/contracts/documentReview";
import { links } from "../links";
import MyEmptyState from "../features/mypage/MyEmptyState";

const filters = ["전체", "분석 전", "확인 필요", "점검 완료"];
const maxFileSize = 10 * 1024 * 1024;

function ContractsPage({ onNavigate, embedded = false }) {
  const { contracts, isLoading, error, load, addContract, renameContract, removeContract, restoreContract, openContractFile } = useContracts();
  const [archive, setArchive] = useState([]);
  const uploadRisk = useUploadAnalysis({ setFiles: setArchive });
  const [review, setReview] = useState(null);
  const refresh = async () => setArchive(await apiRequest(filesPath));
  useEffect(() => { refresh().catch(() => showToast("저장한 서류를 불러오지 못했어요.")); }, []);
  const [isUploading, setIsUploading] = useState(false);
  const [filter, setFilter] = useState("전체");
  const [sort, setSort] = useState("recent");
  const [uploadOpen, setUploadOpen] = useState(false);
  const [renameTarget, setRenameTarget] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [file, setFile] = useState(null);
  const [documentType, setDocumentType] = useState("임대차계약서");
  const [uploadError, setUploadError] = useState("");
  const [toast, setToast] = useState(null);

  const displayedContracts = useMemo(() => contracts
    .filter((contract) => filter === "전체" || contract.status === filter)
    .sort((a, b) => sort === "name" ? a.fileName.localeCompare(b.fileName, "ko") : b.id.localeCompare(a.id)), [contracts, filter, sort]);

  const showToast = (message, undo) => {
    setToast({ message, undo });
    window.setTimeout(() => setToast(null), 4500);
  };

  const selectFile = (selectedFile) => {
    if (!selectedFile) return;
    const validType = ["application/pdf", "image/jpeg", "image/png"].includes(selectedFile.type);
    if (!validType) { setUploadError("PDF, JPG, PNG 파일만 추가할 수 있어요."); return; }
    if (selectedFile.size > maxFileSize) { setUploadError("파일 크기는 10MB 이하만 가능해요."); return; }
    setFile(selectedFile);
    setUploadError("");
  };

  const addSelectedContract = async (sample = false) => {
    if (!file && !sample) { setUploadError("추가할 파일을 선택해 주세요."); return; }
    if (!sample) {
      setReview(file); setFile(null); setUploadOpen(false); setUploadError(""); return;
    }
    const newFile = { name: "임대차계약서_합성샘플.pdf" };
    setIsUploading(true);
    try {
      await addContract({ fileName: newFile.name, subtitle: "분석을 시작할 준비가 됐어요 · 방금 전", documentType, region: "대전광역시 유성구" });
    } catch (uploadFailure) {
      setUploadError(uploadFailure.message || "파일을 업로드하지 못했어요.");
      return;
    } finally {
      setIsUploading(false);
    }
    setUploadOpen(false); setFile(null); setUploadError("");
    showToast("계약서를 추가했어요.");
  };

  const openFile = async (contract) => {
    if (!(await openContractFile(contract))) showToast("원본 파일을 열지 못했어요. 팝업 차단을 확인해 주세요.");
  };

  const deleteContract = () => {
    if (!deleteTarget) return;
    const removed = deleteTarget;
    removeContract(removed.id);
    setDeleteTarget(null);
    showToast("계약서를 삭제했어요.", () => restoreContract(removed));
  };

  return <section className={`contracts-page ${embedded ? "is-embedded" : ""}`}>
    <style>{`
      .contracts-page{max-width:1100px;margin:-42px auto 84px;color:#232220}.contracts-page.is-embedded{max-width:none;margin:0}.contracts-page.is-embedded>h1,.contracts-page.is-embedded>.contracts-subtitle{display:none}.contracts-page h1{margin:0;font-size:32px;letter-spacing:-.055em}.contracts-page>.contracts-subtitle{margin:9px 0 26px;color:#6a6762;font-size:14px}.contracts-card{border:1px solid #e4e3e0;border-radius:16px;background:var(--surface-card)}.contracts-head{display:flex;justify-content:space-between;gap:18px;align-items:start;padding:25px 25px 18px}.contracts-head h2{margin:0;font-size:20px}.contracts-head p{margin:7px 0 0;color:#6a6762;font-size:12px}.contracts-add,.contract-row-action.primary{border:0;border-radius:8px;background:#2a2826;color:#fff;font-weight:900}.contracts-add{padding:10px 13px;font-size:13px}.contracts-disclaimer{margin:0 24px;padding:11px 13px;border:1px solid #f2dcad;border-radius:9px;background:#fff8ea;color:#80601e;font-size:12px}.contracts-controls{display:flex;justify-content:space-between;gap:14px;align-items:center;padding:18px 24px;border-bottom:1px solid #e4e3e0}.contracts-filter{display:flex;gap:7px;flex-wrap:wrap}.contracts-filter button{border:1px solid #e4e3e0;border-radius:999px;padding:7px 10px;background:var(--color-surface);color:#4a4845;font-size:12px;font-weight:800}.contracts-filter button.active{border-color:#2a2826;background:#f1f1ef;color:#2a2826}.contracts-sort{border:1px solid #e4e3e0;border-radius:8px;padding:8px 9px;background:var(--color-surface);color:#4a4845;font-size:12px}.contracts-list{padding:0 24px}.contract-row{position:relative;border-bottom:1px solid #e4e3e0}.contract-row-main{display:grid;grid-template-columns:minmax(0,1fr) 96px 92px 30px;gap:12px;align-items:center;min-height:72px}.contract-row-document{display:flex;min-width:0;gap:11px;align-items:center;border:0;background:transparent;text-align:left;cursor:pointer}.contract-row-file-icon{display:grid;flex:0 0 auto;place-items:center;width:34px;height:34px;border-radius:9px;background:#f1f1ef;color:#2a2826}.contract-row-document strong,.contract-row-document small{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.contract-row-document strong{font-size:13px;color:#232220}.contract-row-document small{margin-top:5px;color:#6a6762;font-size:11px}.contract-row-status{display:flex;gap:5px;align-items:center;font-size:11px;font-weight:900}.contract-row-status.is-pending{color:#6a6762}.contract-row-status.is-analyzing{color:#2375b9}.contract-row-status.is-warning{color:#ba791b}.contract-row-status.is-complete{color:#2a2826}.contract-row-status.is-failed{color:#c75a52}.contract-row-action{padding:8px;border:1px solid #d3d1cc;border-radius:8px;background:var(--color-surface);color:#2a2826;font-size:12px;font-weight:900}.contract-row-action.secondary{background:#f6f6f4}.contract-row-progress{display:flex;gap:6px;align-items:center;color:#6a6762;font-size:12px;font-weight:800}.contract-row-progress i{width:11px;height:11px;border:2px solid #d3d1cc;border-top-color:#2a2826;border-radius:50%;animation:contract-spin .8s linear infinite}.contract-row-menu{position:relative}.contract-row-more{border:0;background:transparent;color:#4a4845;font-size:21px;line-height:1}.contract-row-menu-popover{position:absolute;z-index:3;right:0;top:30px;width:100px;padding:5px;border:1px solid #e4e3e0;border-radius:8px;background:var(--color-surface);box-shadow:0 8px 20px #23222022}.contract-row-menu-popover button{width:100%;padding:7px;border:0;border-radius:5px;background:var(--color-surface);color:#4a4845;text-align:left;font-size:12px}.contract-row-menu-popover .danger{color:#bf544d}.contract-row-detail{display:grid;grid-template-columns:repeat(4,1fr);gap:10px;margin:0 0 14px;padding:13px;border-radius:10px;background:#f6f6f4}.contract-row-detail div{min-width:0}.contract-row-detail .summary{grid-column:span 2}.contract-row-detail dt{color:#6a6762;font-size:10px}.contract-row-detail dd{margin:4px 0 0;color:#4a4845;font-size:11px;font-weight:800}.contracts-empty{padding:68px 24px;text-align:center;color:#6a6762}.contracts-empty button{margin-left:8px;border:0;background:transparent;color:#2a2826;font-weight:900}.contracts-error{padding:46px 24px;text-align:center;color:#8d574e}.contracts-error button{margin-left:8px;border:0;background:transparent;color:#2a2826;font-weight:900}.contracts-modal-backdrop{position:fixed;z-index:30;inset:0;display:grid;place-items:center;padding:20px;background:#23222075}.contracts-modal{width:min(100%,460px);padding:24px;border-radius:16px;background:var(--surface-card);box-shadow:0 20px 50px #23222044}.contracts-modal-head{display:flex;justify-content:space-between;align-items:center}.contracts-modal h3{margin:0;font-size:20px}.contracts-modal-head button{border:0;background:transparent;font-size:18px}.contracts-modal p{color:#6a6762;font-size:12px;line-height:1.55}.contracts-file-input{display:grid;gap:7px;margin:17px 0;font-size:12px;font-weight:900}.contracts-file-input input,.contracts-modal select,.contracts-modal input{width:100%;box-sizing:border-box;padding:10px;border:1px solid #d3d1cc;border-radius:8px;color:#4a4845}.contracts-error-message{margin:9px 0;color:#bc514a;font-size:12px}.contracts-modal-actions{display:flex;justify-content:flex-end;gap:8px;margin-top:20px}.contracts-modal-actions button{padding:10px 12px;border:1px solid #d3d1cc;border-radius:8px;background:var(--color-surface);color:#4a4845;font-weight:900}.contracts-modal-actions .primary{border-color:#2a2826;background:#2a2826;color:#fff}.contracts-toast{position:fixed;z-index:40;right:24px;bottom:24px;display:flex;gap:12px;align-items:center;padding:12px 14px;border-radius:9px;background:#232220;color:#fff;font-size:13px;font-weight:800;box-shadow:0 9px 25px #23222033}.contracts-toast button{border:0;background:transparent;color:#d3d1cc;font-weight:900}@keyframes contract-spin{to{transform:rotate(360deg)}}@media(max-width:760px){.contracts-page{margin:-15px 0 70px}.contracts-page.is-embedded{margin:0}.contracts-head{padding:19px;display:block}.contracts-add{margin-top:14px}.contracts-disclaimer{margin:0 19px}.contracts-controls{padding:16px 19px;align-items:start;flex-direction:column}.contracts-list{padding:0 19px}.contract-row-main{grid-template-columns:minmax(0,1fr) 28px;gap:8px;padding:12px 0}.contract-row-status{grid-column:1;grid-row:2}.contract-row-action,.contract-row-progress{grid-column:1;grid-row:3;width:max-content}.contract-row-menu{grid-column:2;grid-row:1}.contract-row-detail{grid-template-columns:1fr 1fr}.contract-row-detail .summary{grid-column:span 2}}
      .contracts-page.is-embedded .contracts-head{justify-content:flex-end}
      .contracts-page.is-embedded .mo-archive>h2{margin-bottom:14px}
    `}</style>
    <h1>계약서 분석 내역</h1><p className="contracts-subtitle">내 주거 조건, 비교 기록, 계약 준비를 한곳에서 관리하세요.</p>
    {uploadRisk.panel}
    <ContractArchive files={archive} refresh={refresh} showDescription={!embedded} onAnalyze={uploadRisk.enqueue} />
    {review && <DocumentReviewModal file={review} itemId={documentType === "임대차계약서" ? 2 : "rentTransfer"}
      onClose={() => setReview(null)} onSaved={(stored, kind) => {
        uploadRisk.clear();
        uploadRisk.enqueue(stored, kind);
        setArchive(prev=>[stored,...prev]); setReview(null); showToast("마스킹본을 내 서류에 저장했어요.");
      }} />}
    <section className="contracts-card"><header className="contracts-head">{!embedded && <div><h2>계약서 분석 내역</h2><p>분석한 계약서와 점검 결과를 관리합니다.</p></div>}<button className="contracts-add" type="button" onClick={() => setUploadOpen(true)}><FaPlus aria-hidden="true" /> 계약서 추가</button></header><p className="contracts-disclaimer"><FaExclamationTriangle aria-hidden="true" /> 서비스 내부 모의 검토이며 최종 판단은 기관·전문가 확인이 필요합니다.</p><div className="contracts-controls"><div className="contracts-filter">{filters.map((item) => <button type="button" className={filter === item ? "active" : ""} onClick={() => setFilter(item)} key={item}>{item}</button>)}</div><select className="contracts-sort" value={sort} onChange={(event) => setSort(event.target.value)} aria-label="계약서 정렬"><option value="recent">최근순</option><option value="name">이름순</option></select></div>{isLoading ? <div className="contracts-list"><Skeleton variant="contract" label="계약서 목록을 불러오고 있어요." /></div> : error ? <MyEmptyState className="contracts-empty-state" tone="error" icon={FaExclamationTriangle} title="계약서 목록을 불러오지 못했어요" description={error} actionLabel="다시 시도" onAction={load} /> : <div className="contracts-list">{displayedContracts.length ? displayedContracts.map((contract) => <ContractRow key={contract.id} contract={contract} onAction={() => onNavigate?.(links.contractAnalysis(contract.id))} onRequestRename={setRenameTarget} onRequestDelete={setDeleteTarget} onRequestOpenFile={openFile} />) : <MyEmptyState className="contracts-empty-state" icon={FaFileAlt} title="아직 분석한 계약서가 없어요" description="계약서를 올리면 위험 조항과 확인할 항목을 정리해 드려요." actionLabel="계약서 추가" onAction={() => setUploadOpen(true)} />}</div>}</section>
    {uploadOpen && <div className="contracts-modal-backdrop" role="presentation"><section className="contracts-modal" role="dialog" aria-modal="true" aria-label="계약서 추가"><div className="contracts-modal-head"><h3>계약서 추가</h3><button type="button" onClick={() => setUploadOpen(false)} aria-label="닫기"><FaTimes /></button></div><p>PDF·JPG·PNG 파일을 10MB 이하로 추가할 수 있어요.</p><label className="contracts-file-input">파일 선택<input type="file" accept=".pdf,.jpg,.jpeg,.png" onChange={(event) => selectFile(event.target.files?.[0])} /></label><label className="contracts-file-input">서류 유형<select value={documentType} onChange={(event) => setDocumentType(event.target.value)}><option>임대차계약서</option><option>월세 이체내역</option></select></label>{file && <p>{file.name}</p>}{uploadError && <p className="contracts-error-message">{uploadError}</p>}<div className="contracts-modal-actions"><button type="button" onClick={() => addSelectedContract(true)} disabled={isUploading}>합성 샘플 사용</button><button type="button" className="primary" onClick={() => addSelectedContract()} disabled={isUploading}>{isUploading ? "업로드 중" : "인식 결과 확인"}</button></div></section></div>}
    {renameTarget && <div className="contracts-modal-backdrop" role="presentation"><form className="contracts-modal" onSubmit={(event) => { event.preventDefault(); const name = new FormData(event.currentTarget).get("fileName")?.toString().trim(); if (name) { renameContract(renameTarget.id, name); showToast("이름을 변경했어요."); setRenameTarget(null); } }}><div className="contracts-modal-head"><h3>이름 변경</h3><button type="button" onClick={() => setRenameTarget(null)} aria-label="닫기"><FaTimes /></button></div><label className="contracts-file-input">파일명<input name="fileName" defaultValue={renameTarget.fileName} /></label><div className="contracts-modal-actions"><button type="button" onClick={() => setRenameTarget(null)}>취소</button><button className="primary" type="submit">변경</button></div></form></div>}
    {deleteTarget && <div className="contracts-modal-backdrop" role="presentation"><section className="contracts-modal" role="dialog" aria-modal="true" aria-label="계약서 삭제"><h3>계약서를 삭제할까요?</h3><p>{deleteTarget.fileName}만 삭제됩니다.</p><div className="contracts-modal-actions"><button type="button" onClick={() => setDeleteTarget(null)}>취소</button><button type="button" className="primary" onClick={deleteContract}>삭제</button></div></section></div>}
    {toast && <div className="contracts-toast" role="status">{toast.message}{toast.undo && <button type="button" onClick={() => { toast.undo(); setToast(null); }}>실행 취소</button>}</div>}
  </section>;
}

export default ContractsPage;
