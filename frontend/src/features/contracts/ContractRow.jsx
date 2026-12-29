// 계약서 행 컴포넌트를 표시합니다.
import React, { useState } from "react";
import {
  FaChevronRight,
  FaEllipsisH,
  FaCheckCircle,
  FaExclamationTriangle,
  FaFileAlt,
  FaHourglassHalf,
  FaRegClock,
  FaTimesCircle,
} from "react-icons/fa";

const statusOptions = {
  // 줄마다 같은 크기의 연한 버튼을 두고, 확인이 필요하거나 실패한 경우만 색으로 구분합니다.
  "분석 전": { icon: FaRegClock, className: "is-pending", action: "분석하기", actionType: "neutral" },
  "분석 중": { icon: FaHourglassHalf, className: "is-analyzing", action: "분석 중", actionType: "progress" },
  "확인 필요": { icon: FaExclamationTriangle, className: "is-warning", action: "확인하기", actionType: "warn" },
  "점검 완료": { icon: FaCheckCircle, className: "is-complete", action: "결과 보기", actionType: "neutral" },
  실패: { icon: FaTimesCircle, className: "is-failed", action: "다시 시도", actionType: "danger" },
};

// 예전에는 새 사용자에게 예시 계약서 5건을 넣어 주었습니다. 이미 저장된 예시를 실제 서류와 구분합니다.
const isSample = (contract) => !contract.fileId && /^contract-[1-5]$/.test(contract.id);

function ContractRow({ contract, onAction, onRequestRename, onRequestDelete, onRequestOpenFile }) {
  const [expanded, setExpanded] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const status = statusOptions[contract.status] ?? statusOptions["분석 전"];
  const StatusIcon = status.icon;
  const isAnalyzing = contract.status === "분석 중";

  return (
    <article className={`contract-row ${expanded ? "is-expanded" : ""}`}>
      <div className="contract-row-main">
        <button
          type="button"
          className="contract-row-document"
          onClick={() => setExpanded((value) => !value)}
          aria-expanded={expanded}
          aria-controls={`contract-detail-${contract.id}`}
        >
          <span className="contract-row-file-icon" aria-hidden="true"><FaFileAlt /></span>
          <span>
            <strong>{contract.fileName}{isSample(contract) && <em className="contract-row-sample">예시</em>}</strong>
            {contract.subtitle && <small>{contract.subtitle}</small>}
          </span>
        </button>

        <span className={`contract-row-status ${status.className}`}><StatusIcon aria-hidden="true" />{contract.status}</span>

        {isAnalyzing ? (
          <span className="contract-row-progress" aria-label="분석 진행 중"><i />처리 중</span>
        ) : (
          <button type="button" className={`contract-row-action ${status.actionType}`} onClick={() => onAction?.(contract)}>{status.action}<FaChevronRight aria-hidden="true" /></button>
        )}

        <div className="contract-row-menu">
          <button type="button" className="contract-row-more" onClick={() => setMenuOpen((value) => !value)} aria-label={`${contract.fileName} 더보기`} aria-expanded={menuOpen}><FaEllipsisH aria-hidden="true" /></button>
          {menuOpen && (
            <div className="contract-row-menu-popover" role="menu">
              {contract.fileId && <button type="button" role="menuitem" onClick={() => { setMenuOpen(false); onRequestOpenFile?.(contract); }}>원본 보기</button>}
              <button type="button" role="menuitem" onClick={() => { setMenuOpen(false); onRequestRename?.(contract); }}>이름 변경</button>
              <button type="button" role="menuitem" className="danger" onClick={() => { setMenuOpen(false); onRequestDelete?.(contract); }}>삭제</button>
            </div>
          )}
        </div>
      </div>

      {expanded && (
        <dl className="contract-row-detail" id={`contract-detail-${contract.id}`}>
          <div><dt>문서 유형</dt><dd>{contract.documentType ?? "정보 없음"}</dd></div>
          <div><dt>관련 지역</dt><dd>{contract.region ?? "정보 없음"}</dd></div>
          <div><dt>업로드일</dt><dd>{contract.uploadedAt ?? "정보 없음"}</dd></div>
          <div className="summary"><dt>점검 요약</dt><dd>{contract.summary ?? "정보 없음"}</dd></div>
        </dl>
      )}
    </article>
  );
}

export default ContractRow;
