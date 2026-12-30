// 비교 집 카드 컴포넌트를 표시합니다.
import React from "react";
import { CompareBadge } from "./MaruCompareSummary";
import { formatArea, formatBreakdown, formatManwon, formatStation } from "./compareHomes";

function Total({ sum, prefix = "", requireComplete = false }) {
  return <>
    <strong>{sum.total == null || (requireComplete && sum.incomplete) ? "미확인" : prefix + formatManwon(sum.total)}</strong>
    {sum.incomplete && sum.total != null && <span className="journey-tag" data-tone="check">일부 항목 미입력</span>}
  </>;
}

/**
 * 비교 카드 한 장. entry는 compareHomes().perHome의 항목.
 * 카드를 누르면 선택되고, 안쪽의 링크·버튼·접기 요소는 각자 동작한다.
 * monthlyNote: ② 아래에 덧붙일 짧은 안내 (시연의 지원금 반영 금액 등)
 */
export default function CompareHomeCard({ entry, picked, onPick, monthlyNote, note, children }) {
  const { home, metrics, badge } = entry;
  const { initial, monthly, station, area } = metrics;
  function pickFromCard(event) {
    if (event.target.closest("a, button, summary, details, input, label")) return;
    onPick();
  }
  return (
    <article className="journey-home journey-compare-card" data-selected={picked} onClick={pickFromCard}>
      <div className="journey-compare-top">
        <label className="journey-pick">
          <input type="radio" name="journey-compare-pick" checked={picked} onChange={onPick} />
          {picked ? "✓ 선택한 매물" : "이 매물 선택"}
        </label>
        <CompareBadge badge={badge} />
      </div>
      <h3>{home.title}</h3>
      {note && <p className="journey-meta">{note}</p>}
      {home.sourceKind === "RENTAL_TRANSACTION" && <p className="journey-meta">
        검색 당시 생활환경 {home.lifestyleScore == null ? "점수 미산정" : `${home.lifestyleScore}점${home.lifestyleRank != null ? ` · ${home.lifestyleRank}위` : ""}`}
      </p>}
      <dl className="journey-metrics">
        <div>
          <dt>① 초기 필요 자금</dt>
          <dd><Total sum={initial} /></dd>
          <dd><small>{formatBreakdown(initial)}</small></dd>
        </div>
        <div>
          <dt>② 월 고정 주거비</dt>
          <dd><Total sum={monthly} prefix="월 " requireComplete={home.sourceKind === "RENTAL_TRANSACTION"} /></dd>
          <dd><small>{formatBreakdown(monthly)}</small></dd>
          {monthlyNote && <dd><small>{monthlyNote}</small></dd>}
        </div>
        <div>
          <dt>③ 통근 거리</dt>
          <dd><strong>{formatStation(station)}</strong></dd>
        </div>
        <div>
          <dt>④ 전용 면적</dt>
          <dd><strong>{formatArea(area)}</strong></dd>
        </div>
      </dl>
      {children}
    </article>
  );
}

/** 집 비교하기 하단 버튼 두 개 */
export function CompareFooter({ hasHomes, canAdd, addHint, picked, onAdd, onSave, saved, onConfirm, confirmDisabled = false, confirmLabel = "선택한 매물 계약·보증 확인으로 이동" }) {
  return (
    <div className="journey-compare-footer">
      <div className="journey-compare-buttons">
        <button type="button" disabled={!canAdd} onClick={onAdd}>{hasHomes ? "다른 매물 추가" : "매물 추가"}</button>
        {onSave && <button type="button" disabled={!picked || saved} onClick={onSave}>{saved ? "선택 저장됨" : "이 매물 선택해 두기"}</button>}
        <button className="journey-primary" type="button" disabled={!picked || confirmDisabled} aria-describedby="journey-compare-hint" onClick={onConfirm}>
          {confirmLabel}
        </button>
      </div>
      <p id="journey-compare-hint" className="journey-meta" role="status">
        {confirmDisabled ? "정책을 확인하려면 실거래 사례나 직접 등록한 매물을 선택해 주세요." : picked ? "선택한 매물 · " + picked.title : "비교한 매물 중 하나를 선택해 주세요."}
        {addHint && " · " + addHint}
      </p>
    </div>
  );
}
