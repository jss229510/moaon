import React, { useEffect, useRef, useState } from "react";
import { UPLOAD_ACCEPT, UPLOAD_NOTICE, UPLOAD_TYPES_LABEL, fileExtension, guessDocument, rejectionMessage, splitUploads, uploadKind } from "../utils/uploadFiles";
import { loadUserState, saveUserState } from "../utils/userStateSync";

function DocumentIcon({ type }) {
  const paths = {
    id: <><rect x="3" y="5" width="18" height="14" rx="2" /><circle cx="8" cy="12" r="2" /><path d="M12 10h6M12 14h6" /></>,
    resident: <><circle cx="12" cy="8" r="3" /><path d="M5 21c.8-4.2 3.1-6 7-6s6.2 1.8 7 6M4 3h16v18H4" /></>,
    contract: <><path d="M7 3h8l3 3v15H7V3Z" /><path d="M15 3v4h4M10 12h5M10 16h5" /><path d="m9 9 1 1 2-2" /></>,
    income: <><ellipse cx="12" cy="6" rx="7" ry="3" /><path d="M5 6v6c0 1.7 3.1 3 7 3s7-1.3 7-3V6M5 12v6c0 1.7 3.1 3 7 3s7-1.3 7-3v-6" /></>,
    bank: <><rect x="3" y="5" width="18" height="14" rx="2" /><path d="M3 9h18M7 15h4" /></>,
  };

  return <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[type]}</svg>;
}

const documents = [
  ["신분 확인 서류", "주민등록증, 운전면허증, 여권 등", <DocumentIcon type="id" />],
  ["주민등록등본", "주소지 및 세대원 확인용", <DocumentIcon type="resident" />],
  ["임대차계약서", "보증금, 월세, 계약기간 등 필수 기재사항 확인", <DocumentIcon type="contract" />],
  ["소득 증빙 서류", "근로소득 원천징수영수증, 소득금액증명원 등", <DocumentIcon type="income" />],
  ["통장 사본", "지원금 수령 계좌 확인용", <DocumentIcon type="bank" />],
];

const demoPolicies = [
  { id: "monthly", title: "청년 월세 지원", maxDeposit: 5000, required: [0, 1, 2, 3, 4] },
  { id: "housing", title: "LH·SH 청약", required: [0, 1, 3] },
  { id: "moving", title: "지역 청년 이사 지원", region: /^(대전|대전광역시)(\s|$)/, maxDeposit: 3000, required: [0, 1, 2, 4] },
];

const leaseDocumentIndex = 2;
const documentNames = documents.map(([name]) => name);
const leaseReviewExample = [
  ["계약서 주소", "대전광역시 유성구 예시로 12, 302호"],
  ["임대인 일치 여부", "일치 · 계약서의 임대인과 등기부등본의 소유자 비교 예시"],
  ["월 관리비", "월 7만 원 · 수도 포함, 전기·가스 별도"],
  ["입주 예정일", "2026년 12월 15일"],
];

function readSavedValue(key) {
  try {
    return JSON.parse(window.sessionStorage.getItem(key));
  } catch {
    return null;
  }
}

function DocumentsPage({ onNotify }) {
  const [draft] = useState(() => readSavedValue("housingRecommendationDraft"));
  const [checked, setChecked] = useState(() => readSavedValue("housingDocumentChecklist") ?? {});
  const [files, setFiles] = useState([]);
  const [policyId, setPolicyId] = useState(null);
  const [isPolicyOpen, setIsPolicyOpen] = useState(true);
  const [leaseFile, setLeaseFile] = useState(null);
  const [leasePreviewUrl, setLeasePreviewUrl] = useState("");
  const [confirmedLeaseFields, setConfirmedLeaseFields] = useState({});
  const leaseDialog = useRef(null);
  const fileInput = useRef(null);
  const autoOpenLease = useRef(true);
  const filesRef = useRef(files);
  filesRef.current = files;
  const area = draft?.desiredArea?.trim();
  const deposit = String(draft?.deposit ?? "").trim() ? Number(draft.deposit) : NaN;
  const policies = area ? demoPolicies.filter((policy) =>
    (!policy.region || policy.region.test(area)) &&
    (policy.maxDeposit === undefined || (deposit >= 0 && deposit <= policy.maxDeposit))
  ) : demoPolicies;
  const selectedPolicy = policies.find((policy) => policy.id === policyId);
  const visibleDocuments = selectedPolicy?.required ?? documents.map((_, index) => index);

  useEffect(() => {
    loadUserState("documents")
      .then((value) => {
        if (value && typeof value === "object" && !Array.isArray(value)) setChecked(value);
      })
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    if (!leaseFile) {
      autoOpenLease.current = true;
      return;
    }

    const url = URL.createObjectURL(leaseFile);
    setLeasePreviewUrl(url);
    if (autoOpenLease.current && !leaseDialog.current?.open) leaseDialog.current?.showModal();
    autoOpenLease.current = true;

    return () => URL.revokeObjectURL(url);
  }, [leaseFile]);

  // 화면을 떠날 때 미리보기용 URL 정리
  useEffect(() => () => filesRef.current.forEach((file) => URL.revokeObjectURL(file.url)), []);

  const toggleChecked = (index) => {
    setChecked((items) => ({ ...items, [index]: !items[index] }));
  };

  const addFiles = (event) => {
    const selectedFiles = Array.from(event.target.files);
    event.target.value = "";
    if (!selectedFiles.length) return;
    const split = splitUploads(selectedFiles);
    // 서류 종류는 파일 이름으로 알아본다. 모르면 documentIndex가 null이고 체크리스트는 사용자가 직접 체크한다.
    const added = split.accepted.map((file) => {
      const documentName = guessDocument(file.name, documentNames);
      const index = documentNames.indexOf(documentName);
      return {
        id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
        file,
        name: file.name,
        documentIndex: index >= 0 ? index : null,
        documentName,
        url: URL.createObjectURL(file),
        kind: uploadKind(file.name),
      };
    });
    const recognized = [...new Set(added.map((file) => file.documentIndex).filter((index) => index !== null))];
    if (added.length) {
      setFiles((previous) => [...previous, ...added]);
      if (recognized.length) setChecked((items) => ({ ...items, ...Object.fromEntries(recognized.map((index) => [index, true])) }));
      const lease = added.filter((file) => file.documentIndex === leaseDocumentIndex).at(-1);
      if (lease) {
        setLeaseFile(lease.file);
        setConfirmedLeaseFields({});
      }
    }
    onNotify([
      added.length ? `${added.length}개를 올렸어요.` : "",
      recognized.length ? `${recognized.map((index) => documents[index][0]).join(", ")} 항목을 체크했어요.` : "",
      added.some((file) => file.documentIndex === null) ? "종류를 알 수 없는 파일은 오른쪽 체크리스트에서 직접 체크해 주세요." : "",
      rejectionMessage(split),
    ].filter(Boolean).join(" "));
  };

  const removeFile = (target) => {
    URL.revokeObjectURL(target.url);
    const remaining = files.filter((file) => file.id !== target.id);
    setFiles(remaining);

    // 같은 종류의 파일이 더 없으면 체크도 해제 (종류를 모르는 파일은 체크를 건드리지 않음)
    if (target.documentIndex !== null && !remaining.some((file) => file.documentIndex === target.documentIndex)) {
      setChecked((items) => ({ ...items, [target.documentIndex]: false }));
    }

    if (target.file === leaseFile) {
      const nextLease = remaining.filter((file) => file.documentIndex === leaseDocumentIndex).at(-1);
      leaseDialog.current?.close();
      autoOpenLease.current = false;
      setLeaseFile(nextLease?.file ?? null);
      setConfirmedLeaseFields({});
      if (!nextLease) setLeasePreviewUrl("");
    }

    onNotify(`${target.name} 파일을 삭제했습니다.`);
  };

  const selectPolicy = (id) => {
    setPolicyId(id);
  };

  const saveChecklist = () => {
    try {
      window.sessionStorage.setItem("housingDocumentChecklist", JSON.stringify(checked));
      saveUserState("documents", checked).catch(() => undefined);
      onNotify("이 탭에 서류 준비 상태를 저장했습니다.");
    } catch {
      onNotify("서류 준비 상태를 저장할 수 없습니다.");
    }
  };

  return (
    <section className="document-review">
      <style>{`
        .document-review{width:100%;max-width:1540px;margin:0 auto;color:#14233b}.document-hero{display:grid;grid-template-columns:1.05fr .75fr;min-height:280px;align-items:center;gap:35px}.document-kicker{margin:0 0 12px;color:#1d4ed8;font-size:14px;font-weight:900;letter-spacing:.08em}.document-hero h1{margin:0;font-size:clamp(42px,4.1vw,65px);line-height:1.1;letter-spacing:-.07em}.document-hero h1 b{color:#1d4ed8}.document-hero p{margin:22px 0 0;color:#5d6c7c;font-size:17px;line-height:1.6}.document-visual{display:grid;place-items:center}.document-visual svg{width:min(100%,420px);height:245px}.document-grid{display:grid;grid-template-columns:1.1fr .9fr;gap:24px}.upload-zone{display:grid;place-items:center;min-height:350px;padding:35px;border:2px dashed #bfdbfe;border-radius:17px;background:linear-gradient(145deg,#fbfdff,#f7faff);text-align:center}.upload-icon{display:grid;place-items:center;width:66px;height:66px;border-radius:50%;background:#eff6ff;color:#1d4ed8;font-size:35px}.upload-zone h2{margin:18px 0 8px;font-size:24px}.upload-zone p{margin:0;color:#687d78;font-size:14px;line-height:1.6}.upload-zone button,.save-checklist{margin-top:20px;padding:12px 17px;border:0;border-radius:8px;background:#1d4ed8;color:#fff;font-weight:900}.upload-hint{display:flex;gap:13px;flex-wrap:wrap;justify-content:center;margin-top:22px;color:#596b85;font-size:11px}.document-benefits{display:grid;grid-template-columns:repeat(3,1fr);gap:12px;margin-top:15px}.document-benefit{padding:17px;border:1px solid #d9e5f8;border-radius:13px;background:#fff}.document-benefit i{color:#1d4ed8;font-size:21px;font-style:normal}.document-benefit b,.document-benefit p{display:block}.document-benefit b{margin-top:9px;font-size:13px}.document-benefit p{margin:5px 0 0;color:#596b85;font-size:11px;line-height:1.45}.document-checklist{padding:26px;border:1px solid #d9e5f8;border-radius:17px;background:#fff}.document-checklist-head{display:flex;justify-content:space-between;gap:15px;align-items:start}.document-checklist h2{margin:0;font-size:22px}.document-checklist-head button{border:0;background:transparent;color:#1d4ed8;font-size:12px;font-weight:900}.document-item{display:flex;gap:13px;align-items:center;padding:15px 0;border-bottom:1px solid #d9e5f8}.document-item input{accent-color:#1d4ed8}.document-item i{display:grid;place-items:center;width:33px;height:33px;border-radius:9px;background:#eff6ff;color:#1d4ed8;font-style:normal}.document-item span span{display:block;margin-top:4px;color:#596b85;font-size:11px}.review-history{display:flex;gap:16px;align-items:center;margin-top:24px;padding:19px 22px;border-radius:14px;background:#f7faff}.review-history h3{margin:0;font-size:14px}.review-file{display:grid;gap:4px;flex:1;font-size:12px}.review-file span{color:#596b85}.review-status{padding:6px 9px;border-radius:999px;background:#dbeafe;color:#1d4ed8;font-size:11px;font-weight:900}.review-history button{border:0;background:transparent;color:#1d4ed8;font-weight:900}@media(max-width:900px){.document-hero,.document-grid{grid-template-columns:1fr}.document-visual{display:none}}@media(max-width:700px){.document-hero{min-height:auto;padding:15px 0 35px}.document-hero h1{font-size:42px}.document-benefits{grid-template-columns:1fr}.document-checklist{padding:20px}.review-history{display:block}.review-history>*{margin:7px 0}}
        .document-review{container-type:inline-size}
        .document-grid{align-items:stretch}
        .document-checklist{position:relative}
        .document-review .upload-zone{min-height:240px;padding:16px}
        .upload-zone h2{margin:10px 0 5px;font-size:22px}
        .upload-zone button,.upload-hint{margin-top:10px}
        .document-checklist-head{display:block}
        .document-upload-column{min-width:0;display:flex;flex-direction:column}
        .document-upload-column>.upload-zone{flex:1}
        .document-upload-column .review-history{margin-top:16px;flex-wrap:wrap}
        .document-policy-panel{position:absolute;z-index:2;top:26px;right:calc((100cqw - 100vw) / 2 + 24px);display:flex;flex-direction:row-reverse;align-items:center;width:min(234px,calc(100vw - 48px));margin:0}
        .document-checklist-head .document-policy-toggle{z-index:1;flex:0 0 36px;height:56px;margin-left:-1px;border:1px solid #d9e5f8;border-radius:8px;background:#fff;font-size:18px}
        .document-policy-toggle[aria-expanded="false"] + .document-policy-list{visibility:hidden}
        .document-policy-list{flex:1;min-width:0;max-height:300px;overflow-y:auto;padding:14px;border:1px solid #d9e5f8;border-radius:12px;background:#fff;box-shadow:0 10px 30px #172b4d26}
        @media(max-width:700px){.document-policy-panel{top:20px}}
        .document-policy-list p{margin:7px 0;color:#5d6c7c;font-size:12px}
        .document-checklist-head .document-policy-list button{display:block;width:100%;margin-top:6px;padding:11px 9px;border:1px solid #d9e5f8;border-radius:8px;text-align:left}
        .document-policy-list button:hover,.document-policy-list button[aria-pressed="true"]{background:#eff6ff}
        .upload-zone .upload-icon{width:42px;height:42px;margin:0 auto;font-size:25px}
        .review-file{min-width:0;overflow-wrap:anywhere}
        .document-review .upload-zone.has-files{display:flex;flex-direction:column;align-items:stretch;min-height:480px;padding:20px}
        .upload-body{display:flex;flex:1;flex-direction:column;align-items:center;justify-content:center;width:100%;padding:20px 0 8px}
        .review-thumbs{display:flex;flex-direction:column;align-items:center;gap:24px;width:100%;margin:0;padding:0;list-style:none;text-align:left}
        .review-thumbs li{display:grid;gap:8px;width:min(100%,640px);min-width:0}
        .review-thumb{position:relative;border:1px solid #d9e5f8;border-radius:10px;background:#fff;overflow:hidden}
        .review-thumbs a{display:block}
        .upload-zone .review-thumb-remove{position:absolute;top:0;right:0;display:grid;place-items:center;width:34px;height:32px;margin:0;padding:0;border:0;border-radius:0 10px 0 6px;background:rgb(20 35 59 / .8);color:#fff;cursor:pointer;transition:background .15s}
        .review-thumb-remove svg{width:16px;height:16px;fill:none;stroke:currentColor;stroke-width:2.6;stroke-linecap:round}
        .upload-zone .review-thumb-remove:hover{background:rgb(20 35 59 / .95)}
        .upload-zone .review-thumb-remove:focus-visible{outline:2px solid #1d4ed8;outline-offset:2px}
        .upload-zone .lease-reopen{margin-top:14px;background:#fff;border:1px solid #bfdbfe;color:#1d4ed8}
        .document-review .upload-zone .lease-reopen{font-size:14px}
        .document-review .upload-zone .review-thumb-remove::after,.document-review .upload-zone .lease-reopen::after{content:none}
        .review-thumb:hover{border-color:#93c5fd}
        .review-thumbs img{display:block;width:100%;height:auto}
        .review-thumb-pdf{display:block;width:100%;aspect-ratio:1/1.414;border:0}
        .upload-zone .upload-notice{margin-top:6px;color:#b45309;font-size:12px;font-weight:700}
        .review-thumbs .review-file-card{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;min-height:160px;padding:16px;text-decoration:none}
        .review-file-card b{padding:6px 12px;border-radius:8px;background:#eff6ff;color:#1d4ed8;font-size:16px}
        .review-file-card span{color:#596b85;font-size:12px;text-align:center}
        .lease-preview>p{padding:16px;text-align:center}
        .review-thumb-caption{display:grid;gap:2px;color:#596b85;font-size:12px;overflow-wrap:anywhere}
        .review-thumb-caption b{color:#14233b;font-size:13px}
        .lease-review{width:min(1120px,calc(100% - 32px));max-height:calc(100dvh - 32px);padding:22px;border:1px solid #d9e5f8;border-radius:16px;background:#fff;color:#14233b;overflow-wrap:anywhere}
        .lease-review::backdrop{background:#172b4d45}
        .lease-review-header{display:flex;align-items:start;justify-content:space-between;gap:12px}
        .lease-review h2{margin:0;font-size:20px}
        .lease-review p{margin:8px 0;color:#5d6c7c;font-size:14px}
        .lease-review-layout{display:grid;grid-template-columns:minmax(0,1.2fr) minmax(0,1fr);gap:20px;margin-top:16px}
        .lease-review-layout h3{margin:0 0 10px;font-size:16px}
        .lease-preview{display:grid;place-items:center;min-height:240px;border:1px solid #d9e5f8;border-radius:10px;background:#f7faff;overflow:hidden}
        .lease-preview img{display:block;max-width:100%;max-height:min(560px,55dvh);object-fit:contain}
        .lease-preview iframe{width:100%;height:min(560px,55dvh);border:0}
        .lease-review-fields{display:grid;gap:8px}
        .lease-review-field{display:flex;align-items:start;gap:9px;padding:11px;border:1px solid #d9e5f8;border-radius:8px;background:#f7faff;font-size:14px}
        .lease-review-field input{accent-color:#1d4ed8}
        .lease-review-field small{display:block;margin-top:5px;color:#5d6c7c}
        .lease-review-button{padding:8px 12px;border:1px solid #d9e5f8;border-radius:8px;background:#fff;color:#1d4ed8;font-weight:800}
        @media(max-width:700px){.lease-review-layout{grid-template-columns:1fr}}
      `}</style>
      <header className="document-hero"><div><p className="document-kicker">CONTRACT & DOCUMENT CHECK</p><h1>계약서와 신청 서류를<br />계약 전에 <b>점검하세요.</b></h1><p>계약 서류와 청년 지원 정책별 필요 서류를 확인하고 준비 상태를 기록하세요.</p></div><div className="document-visual"><svg viewBox="0 0 420 250" aria-hidden="true"><path d="M46 202c42-74 108-110 184-84 56-56 133-41 161 15v50H46Z" fill="#eff6ff" /><path d="M254 43h99l20 20-13 145H226l13-145Z" fill="#fff" stroke="#93c5fd" strokeWidth="7" /><path d="M273 90h65M273 119h65M273 148h48" stroke="#c3e5da" strokeWidth="8" strokeLinecap="round" /><path d="m246 90 8 8 14-16m-22 38 8 8 14-16m-22 38 8 8 14-16" stroke="#3b82f6" strokeWidth="5" fill="none" /><path d="m101 162 58-49 57 49v52h-115Z" fill="#fff" stroke="#1d4ed8" strokeWidth="7" /><circle cx="307" cy="176" r="40" fill="#fff" stroke="#1d4ed8" strokeWidth="9" /><path d="m288 176 12 12 24-28" stroke="#1d4ed8" strokeWidth="8" fill="none" strokeLinecap="round" /></svg></div></header>
      <div className="document-grid">
        <div className="document-upload-column">
          <section className={files.length > 0 ? "upload-zone has-files" : "upload-zone"}>
            <div className="upload-head">
              <span className="upload-icon" aria-hidden="true">⇧</span>
              <h2>계약서 또는 서류 올리기</h2>
              <p>파일 이름으로 서류 종류를 알아보고 오른쪽 체크리스트에 체크해요.</p>
              <input ref={fileInput} type="file" hidden multiple accept={UPLOAD_ACCEPT} aria-label="서류 파일 선택" aria-describedby="document-upload-notice" onChange={addFiles} />
              <button type="button" onClick={() => fileInput.current?.click()}>파일 선택</button>
              <div className="upload-hint"><span>{UPLOAD_TYPES_LABEL} · 파일당 최대 20MB</span></div>
              <p className="upload-notice" id="document-upload-notice">{UPLOAD_NOTICE}</p>
            </div>
            {files.length > 0 && (
              <div className="upload-body">
                <ul className="review-thumbs" aria-label="이번 화면에서 추가한 파일">
                  {files.map((file) => (
                    <li key={file.id}>
                      <div className="review-thumb">
                        {file.kind === "pdf"
                          ? <iframe className="review-thumb-pdf" src={`${file.url}#toolbar=0&view=FitH`} title={`${file.name} PDF 미리보기`} />
                          : file.kind === "image" ? (
                            <a href={file.url} target="_blank" rel="noopener noreferrer" aria-label={`${file.name} 원본 새 탭에서 열기`}>
                              <img src={file.url} alt={`${file.documentName ?? file.name} 첨부 이미지`} />
                            </a>
                          ) : (
                            <a className="review-file-card" href={file.url} download={file.name} aria-label={`${file.name} 내려받아 열기`}>
                              <b>{fileExtension(file.name).toUpperCase()}</b><span>미리보기를 지원하지 않는 형식이에요 · 눌러서 내려받기</span>
                            </a>
                          )}
                        <button type="button" className="review-thumb-remove" aria-label={`${file.name} 삭제`} onClick={() => removeFile(file)}>
                          <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 3l10 10M13 3L3 13" /></svg>
                        </button>
                      </div>
                      <span className="review-thumb-caption"><b>{file.documentName ?? "종류 미확인"}</b>{file.name}</span>
                    </li>
                  ))}
                </ul>
                {leaseFile && <button type="button" className="lease-reopen" onClick={() => leaseDialog.current?.showModal()}>계약서 검토 다시 열기</button>}
              </div>
            )}
          </section>
        </div>
        <section className="document-checklist">
          <div className="document-checklist-head">
            <h2>{selectedPolicy ? selectedPolicy.title : "월세 계약·청년 지원"} 체크리스트</h2>
            <div className="document-policy-panel">
              <button
                className="document-policy-toggle"
                type="button"
                aria-controls="document-policy-list"
                aria-expanded={isPolicyOpen}
                aria-label={isPolicyOpen ? "정책 목록 접기" : "정책 목록 펼치기"}
                onClick={() => setIsPolicyOpen((open) => !open)}
              >
                {isPolicyOpen ? ">" : "<"}
              </button>
              <div className="document-policy-list" id="document-policy-list">
                <strong>{area ? "조건에 맞는 정책" : "정책"}</strong>
                <p>데모 정책 · 실제 신청 자격과 서류는 공고를 확인해 주세요.</p>
                {area && <p>희망 지역 {area} {Number.isFinite(deposit) && `· 보증금 ${deposit.toLocaleString("ko-KR")}만 원`}</p>}
                {area && !policies.length && <p>조건에 맞는 정책이 없어요.</p>}
                {policies.map((policy) => (
                  <button key={policy.id} type="button" aria-pressed={policyId === policy.id} onClick={() => selectPolicy(policy.id)}>
                    {policy.title}
                  </button>
                ))}
                {selectedPolicy && <button type="button" onClick={() => selectPolicy(null)}>기본 체크리스트 보기</button>}
              </div>
            </div>
          </div>
          {visibleDocuments.map((index) => {
            const [name, description, icon] = documents[index];
            return (
              <label className="document-item" key={name}>
                <input type="checkbox" checked={Boolean(checked[index])} onChange={() => toggleChecked(index)} />
                <i>{icon}</i>
                <span><b>{name}</b><span>{description}</span></span>
              </label>
            );
          })}
          <button className="save-checklist" type="button" onClick={saveChecklist}>준비 상태 저장</button>
        </section>
      </div>
      <dialog ref={leaseDialog} className="lease-review" aria-labelledby="lease-review-title">
        {leaseFile && (
          <>
            <header className="lease-review-header">
              <div>
                <h2 id="lease-review-title">임대차계약서 검토</h2>
                <p>{leaseFile.name}</p>
              </div>
              <form method="dialog"><button className="lease-review-button" type="submit">닫기</button></form>
            </header>
            <div className="lease-review-layout">
              <section>
                <h3>첨부 원본</h3>
                {leasePreviewUrl && (
                  <div className="lease-preview">
                    {uploadKind(leaseFile.name) === "pdf"
                      ? <iframe src={leasePreviewUrl} title="임대차계약서 PDF 미리보기" />
                      : uploadKind(leaseFile.name) === "image"
                        ? <img src={leasePreviewUrl} alt="첨부한 임대차계약서 원본" />
                        : <p>{fileExtension(leaseFile.name).toUpperCase()} 파일은 브라우저에서 미리 볼 수 없어요. 내려받아 원본을 확인해 주세요.</p>}
                  </div>
                )}
                {leasePreviewUrl && (uploadKind(leaseFile.name) === "document"
                  ? <p><a href={leasePreviewUrl} download={leaseFile.name}>원본 내려받기</a></p>
                  : <p><a href={leasePreviewUrl} target="_blank" rel="noopener noreferrer">원본 새 탭에서 열기</a></p>)}
              </section>
              <section>
                <h3>작성 내용 확인</h3>
                <p>표시된 값은 OCR 화면 예시입니다. 원본과 대조한 항목을 직접 체크해 주세요.</p>
                <div className="lease-review-fields">
                  {leaseReviewExample.map(([label, value]) => (
                    <label className="lease-review-field" key={label}>
                      <input
                        type="checkbox"
                        checked={Boolean(confirmedLeaseFields[label])}
                        onChange={(event) => {
                          const { checked: isConfirmed } = event.target;
                          setConfirmedLeaseFields((fields) => ({ ...fields, [label]: isConfirmed }));
                        }}
                      />
                      <span><b>{label}</b><small>{value}</small></span>
                    </label>
                  ))}
                </div>
              </section>
            </div>
          </>
        )}
      </dialog>
    </section>
  );
}

export default DocumentsPage;
