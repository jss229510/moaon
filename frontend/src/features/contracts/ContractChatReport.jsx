import React from "react";
import "./ContractChatReport.css";

// 서버의 분류 코드와 사용자가 선택한 연결 항목은 서로 다를 수 있다.
export const types = {
  IDENTITY_DOCUMENT: "신분 확인 서류", RESIDENT_REGISTRATION: "주민등록등본",
  LEASE_CONTRACT: "임대차계약서", INCOME_CERTIFICATE: "소득 증빙 서류",
  BANK_ACCOUNT_COPY: "통장 사본", REAL_ESTATE_REGISTER: "등기부등본",
  BUILDING_REGISTER: "건축물대장", NATIONAL_TAX_CERTIFICATE: "국세 납세증명서",
  LOCAL_TAX_CERTIFICATE: "지방세 납세증명서", PRIOR_LEASE_RECORD: "선순위 임대차 정보",
  BROKER_DISCLOSURE_FORM: "중개대상물 확인·설명서", BROKER_GUARANTEE_CERTIFICATE: "공제증서",
  TRANSFER_RECEIPT: "이체확인증", MOVE_IN_CONFIRMATION: "전입신고 완료 확인",
  FIXED_DATE_RECORD: "확정일자 확인", LEASE_REPORT_CERTIFICATE: "임대차 신고필증",
  FAMILY_CERTIFICATE: "가족관계증명서", EMPLOYMENT_CERTIFICATE: "재직 증빙 서류",
};

function statusMessage(item, completed) {
  if (item.status === "MANUAL") return "사용자가 직접 체크한 서류입니다.";
  if (item.status === "VERIFIED") {
    return completed.has(String(item.id))
      ? "분석이 완료된 서류입니다."
      : "서류 판독과 분류가 완료되어 자동으로 체크됐습니다.";
  }
  if (item.status === "NEEDS_REVIEW") {
    if (item.id === "fixedDate") return "확정일자 부여 내역을 확인한 뒤 직접 체크해 주세요.";
    return item.mismatch ? "분류가 일치하지 않아 연결 항목을 확인해야 합니다." : "연결한 서류를 확인해 주세요.";
  }
  return "준비 상태를 확인할 수 없습니다.";
}

export default function ContractChatReport({ overview, files, reviews, activeStage, pending, failed,
  onRetry, onSavedSummary, busy, onPreview, lastFile }) {
  const { groups, completed, total } = overview;
  const analyzed = new Set(files.filter(file => {
    const review = reviews[file.fileId];
    const p = file.progress;
    return p?.analysisStatus === "COMPLETED" && p.detailedAnalysisAllowed &&
      review.verified != null && review.verified !== "mismatch" && String(review.verified) === p.itemId;
  }).map(file => file.progress.itemId));
  return <div className="contract-reports">
    <section className="agent-reply contract-report" aria-label="계약 준비 현황">
    <h3>계약 준비율{!pending && !failed && <strong>{Math.round(100 * completed / total)}%</strong>}</h3>
    {failed ? <div role="alert">저장된 서류 준비 상태를 불러오지 못했어요.
      <button className="agent-action" type="button" onClick={onRetry}>다시 조회</button>
    </div> : pending ? <p role="status">저장된 준비 상태를 확인하고 있어요.</p> : <>
      <p>선택 항목을 포함해 {total}개 중 {completed}개를 준비했어요.</p>
      <progress value={completed} max={total} aria-label="전체 계약 준비율" />
      {groups.map(({ step, items, completed: count }, index) => {
        const rows = items.flatMap(item => item.parts ?? [item]);
        const remaining = rows.filter(row => row.status === "EMPTY");
        const tax = items.find(item => item.id === "tax");
        return <details key={step} open={index === activeStage || rows.some(row => row.checked)}>
          <summary>{step} · {count}/{items.length}</summary>
          {rows.filter(row => row.status !== "EMPTY").map(row =>
            <div className="contract-entry" key={row.id} data-status={row.status}>
              <b>{row.name}</b><p>{statusMessage(row, analyzed)}</p>
            </div>)}
          {remaining.length > 0 && <p className="contract-muted">미준비 · {remaining.map(row => row.name).join(", ")}</p>}
          {tax && <small>납세증명서 {tax.parts.filter(part => part.checked).length}/2 준비 · 국세와 지방세를 모두 준비하면 한 항목으로 계산해요.</small>}
        </details>;
      })}
      <small>자동 체크는 서류 종류가 일치한다는 뜻이에요. 위험 분석은 별도로 진행합니다.</small>
    </>}
    </section>
    {!pending && !failed && <section className="agent-reply contract-report contract-files-report" aria-label="서류별 분류·분석 결과">
      <h3>서류별 분류·분석 결과</h3>
      {!files.length && <p>아직 등록된 서류가 없어요. 파일을 등록하면 판독 결과를 여기에서 확인할 수 있어요.</p>}
      {files.map(file => {
        const review = reviews[file.fileId];
        const type = file.progress?.classificationStatus === "COMPLETED" && types[file.progress.documentTypeCode];
        return <div className="contract-entry" key={file.fileId}>
          <b>{file.originalName}</b>
          <p>{type || "서류 종류 확인 필요"} · OCR {review.ocr} · 분류 {review.classification}</p>
          {review.canAnalyze && <p>계약서 요약 {review.analysis}</p>}
          {review.canAnalyze && file.progress.analysisStatus === "COMPLETED" &&
            <button type="button" className="agent-action" disabled={busy} onClick={() => onSavedSummary(file)}>저장한 요약 보기</button>}
          {lastFile === file.fileId && <button type="button" className="agent-action" onClick={() => onPreview(file)}>마지막 열람본 보기</button>}
        </div>;
      })}
    </section>}
  </div>;
}
