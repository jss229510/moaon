// 이사 여정 서류 업로드 컴포넌트를 표시합니다.
import React, { useEffect, useRef, useState } from "react";
import { formatManwon } from "./compareHomes";
import { UPLOAD_ACCEPT, UPLOAD_NOTICE, UPLOAD_TYPES_LABEL, fileExtension, guessDocument, rejectionMessage, splitUploads, uploadKind } from "../../utils/uploadFiles";

const LEASE = "임대차계약서";

/** 임대차계약서와 대조할 매물 정보. 매물에 값이 없는 항목은 빼고 보여 준다. */
function leaseChecks(home) {
  return [
    ["주소·매물", home.address || home.title],
    ["보증금", home.deposit == null ? null : formatManwon(home.deposit)],
    ["월세", home.rent == null ? null : "월 " + formatManwon(home.rent)],
    ["관리비", home.maintenance == null ? null : "월 " + formatManwon(home.maintenance) + " · 포함 항목도 확인"],
    ["입주 가능일", home.available || null],
  ].filter(([, value]) => value);
}

/**
 * 이사 여정 "계약·보증 확인"에서 바로 서류를 올리는 영역.
 * 파일은 이 화면에서만 미리 보고 서버로 보내지 않는다. 올린 서류 종류는 onUploaded(name)으로 체크리스트에 반영한다.
 */
export default function JourneyDocumentUpload({ home, documentNames, onUploaded }) {
  const [files, setFiles] = useState([]);
  const [message, setMessage] = useState("");
  const [confirmed, setConfirmed] = useState({});
  const fileInput = useRef(null);
  const filesRef = useRef(files);
  filesRef.current = files;
  // 화면을 떠날 때 미리보기 URL 정리
  useEffect(() => () => filesRef.current.forEach(file => URL.revokeObjectURL(file.url)), []);

  function addFiles(event) {
    const selected = Array.from(event.target.files ?? []);
    event.target.value = "";
    if (!selected.length) return;
    const split = splitUploads(selected);
    const accepted = split.accepted.map(file => ({
      id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
      name: file.name,
      documentName: guessDocument(file.name, documentNames),
      url: URL.createObjectURL(file),
      kind: uploadKind(file.name),
    }));
    setFiles(previous => [...previous, ...accepted]);
    const recognized = [...new Set(accepted.map(file => file.documentName).filter(Boolean))];
    recognized.forEach(onUploaded);
    setMessage([
      accepted.length ? `${accepted.length}개를 올렸어요.` : "",
      recognized.length ? `${recognized.join(", ")} 항목을 준비 서류에 체크했어요.` : "",
      accepted.length > accepted.filter(file => file.documentName).length ? "종류를 알 수 없는 파일은 오른쪽 준비 서류에서 직접 체크해 주세요." : "",
      rejectionMessage(split),
    ].filter(Boolean).join(" "));
  }

  function removeFile(target) {
    URL.revokeObjectURL(target.url);
    setFiles(previous => previous.filter(file => file.id !== target.id));
    setMessage(`${target.name} 파일을 뺐어요.`);
  }

  if (!home) {
    return (
      <section className="journey-contract-upload">
        <span className="journey-upload-icon" aria-hidden="true">+</span>
        <h2>계약서와 서류 올리기</h2>
        <p>집 비교하기에서 매물을 선택하면 그 집의 계약서와 서류를 여기서 바로 올릴 수 있어요.</p>
      </section>
    );
  }

  // 계약서로 확인됐거나 종류를 모르는 파일(계약서일 수 있음)이 있으면 매물 정보 대조를 보여 준다.
  const hasLease = files.some(file => file.documentName === LEASE || !file.documentName);
  return (
    <section className="journey-contract-upload" data-has-files={files.length > 0} aria-labelledby="journey-upload-title">
      <span className="journey-upload-icon" aria-hidden="true">+</span>
      <h2 id="journey-upload-title">계약서와 서류 올리기</h2>
      <p>파일 이름으로 서류 종류를 알아보고 오른쪽 준비 서류에 체크해요.</p>
      <input ref={fileInput} type="file" hidden multiple accept={UPLOAD_ACCEPT} aria-label="서류 파일 선택" aria-describedby="journey-upload-notice" onChange={addFiles} />
      <button className="journey-primary" type="button" onClick={() => fileInput.current?.click()}>파일 선택</button>
      <small className="journey-upload-hint">{UPLOAD_TYPES_LABEL} · 파일당 최대 20MB · 파일은 이 화면에서만 미리 보고 서버로 보내지 않아요.</small>
      <small className="journey-upload-notice" id="journey-upload-notice">{UPLOAD_NOTICE}</small>
      {message && <p className="journey-upload-message" role="status">{message}</p>}

      {files.length > 0 && <ul className="journey-upload-files" aria-label="올린 파일">
        {files.map(file => (
          <li key={file.id}>
            <div className="journey-upload-thumb">
              {file.kind === "pdf"
                ? <iframe src={`${file.url}#toolbar=0&view=FitH`} title={`${file.name} PDF 미리보기`} />
                : file.kind === "image"
                  ? <a href={file.url} target="_blank" rel="noopener noreferrer" aria-label={`${file.name} 원본 새 탭에서 열기`}><img src={file.url} alt={`${file.name} 첨부 이미지`} /></a>
                  : <a className="upload-file-card" href={file.url} download={file.name} aria-label={`${file.name} 내려받아 열기`}>
                    <b>{fileExtension(file.name).toUpperCase()}</b><span>미리보기를 지원하지 않는 형식이에요 · 눌러서 내려받기</span>
                  </a>}
              <button type="button" className="journey-upload-remove" aria-label={`${file.name} 빼기`} onClick={() => removeFile(file)}>×</button>
            </div>
            <span><b>{file.documentName ?? "종류 미확인"}</b> {file.name}</span>
          </li>
        ))}
      </ul>}

      {hasLease && <div className="journey-lease-check">
        <h3>계약서와 매물 정보 대조</h3>
        <p>{home.title}의 매물 정보예요. 계약서에 같은 값이 적혀 있는지 원본을 보며 직접 체크해 주세요.</p>
        {leaseChecks(home).map(([label, value]) => (
          <label key={label}>
            <input type="checkbox" checked={Boolean(confirmed[label])} onChange={event => setConfirmed(current => ({ ...current, [label]: event.target.checked }))} />
            <span><b>{label}</b><small>{value}</small></span>
          </label>
        ))}
        <p className="journey-meta">{Object.values(confirmed).filter(Boolean).length}/{leaseChecks(home).length} 항목 확인 · 다르면 계약 전에 중개사에게 확인해 주세요.</p>
      </div>}
    </section>
  );
}
