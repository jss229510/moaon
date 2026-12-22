// 마이페이지 공통 빈 화면: 아이콘 · 제목 · 설명 · 버튼 하나로 모양을 통일합니다.
// card를 주면 흰 카드 안에 넣어(페이지 전체가 빈 경우) 회색 배경 위에서도 또렷하게 보입니다.
import React from "react";
import "../../styles/my-empty-state.css";

export default function MyEmptyState({ icon: Icon, title, description, actionLabel, onAction, tone, card = false, className = "" }) {
  const body = (
    <div className={`my-empty-state${tone === "error" ? " error" : ""}${className ? ` ${className}` : ""}`} role={tone === "error" ? "alert" : undefined}>
      {Icon && <span className="my-empty-icon" aria-hidden="true"><Icon /></span>}
      <strong className="my-empty-title">{title}</strong>
      {description && <p className="my-empty-desc">{description}</p>}
      {actionLabel && <button type="button" className="my-empty-action" onClick={onAction}>{actionLabel}</button>}
    </div>
  );
  return card ? <section className="my-empty-card">{body}</section> : body;
}
