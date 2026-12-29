// 마이페이지 "비교 기록" 화면입니다.
import React, { useState } from "react";
import { FaChartBar } from "react-icons/fa";
import MyEmptyState from "./MyEmptyState";
import { formatViewedAt } from "./marketDisplay";
import { loadRegionCompareHistory, removeRegionComparison } from "../../utils/recentRegionsStore";

function getComparisonSummary(properties = []) {
  const costItems = properties.filter((property) => Number.isFinite(property.rent) && Number.isFinite(property.maintenance));
  const areaItems = properties.filter((property) => Number.isFinite(property.area));
  const scoreItems = properties.filter((property) => Number.isFinite(property.score));
  if (costItems.length < 2 && areaItems.length < 2 && scoreItems.length < 2) return null;

  const lowestCost = costItems.length >= 2 ? costItems.reduce((best, property) => property.rent + property.maintenance < best.rent + best.maintenance ? property : best) : null;
  const largestArea = areaItems.length >= 2 ? areaItems.reduce((best, property) => property.area > best.area ? property : best) : null;
  const bestScore = scoreItems.length >= 2 ? scoreItems.reduce((best, property) => property.score > best.score ? property : best) : null;

  if (bestScore) {
    const summary = [`${bestScore.title}은(는) AI 추천 점수 ${bestScore.score}점으로 현재 조건에서 가장 합리적인 선택이에요.`];
    if (lowestCost && lowestCost.title !== bestScore.title) summary.push(`월 고정비를 최소화하려면 ${lowestCost.title}을(를) 대안으로 볼 수 있어요.`);
    if (largestArea && largestArea.title !== bestScore.title) summary.push(`더 넓은 면적이 우선이면 ${largestArea.title}도 함께 확인하세요.`);
    return summary.join(" ");
  }

  if (lowestCost) return `월 고정비 기준으로는 ${lowestCost.title}이(가) 가장 합리적인 선택이에요.${largestArea && largestArea.title !== lowestCost.title ? ` 넓은 면적이 우선이면 ${largestArea.title}도 함께 확인하세요.` : ""}`;
  return `넓은 면적이 중요하면 ${largestArea.title}을(를) 먼저 확인하세요.`;
}

export default function CompareHistory({ onNavigate }) {
  const [items, setItems] = useState(loadRegionCompareHistory);
  const [deleteTarget, setDeleteTarget] = useState(null);

  const remove = () => {
    setItems(removeRegionComparison(deleteTarget.id));
    setDeleteTarget(null);
  };

  if (!items.length) {
    return <MyEmptyState card icon={FaChartBar} title="저장한 비교가 없어요" description="지역을 2~3곳 골라 비교하면 결과가 여기에 저장돼요." actionLabel="지역 비교하러 가기" onAction={() => onNavigate("property-map-search")} />;
  }

  return <section className="compare-history">
    <header className="compare-history-head"><h2>비교 기록</h2><p>지도에서 직접 비교한 매물 기록이에요.</p></header>
    <div className="compare-history-list">
      {items.map((item) => <article className="compare-history-card" key={item.id}>
        <div className="compare-history-top"><div><h3>{item.regions.join(" vs ")}</h3><div className="compare-region-chips">{item.regions.map((region) => <span key={region}>{region}</span>)}</div></div><small className="compare-history-date">비교 시각 {formatViewedAt(item.comparedAt)}</small></div>
        <div className="compare-history-details"><p><b>AI 요약</b><br />{getComparisonSummary(item.properties) ?? "이전 비교 기록에는 요약에 필요한 수치가 없어요. 새로 비교하면 비용·면적·추천 점수 요약을 확인할 수 있어요."}</p></div>
        <div className="compare-history-actions"><button type="button" onClick={() => setDeleteTarget(item)}>삭제</button></div>
      </article>)}
    </div>
    {deleteTarget && <div className="compare-modal-backdrop"><section className="compare-modal"><h3>비교 기록을 삭제할까요?</h3><p>이 기록은 삭제 후 복구할 수 없어요.</p><div><button type="button" onClick={() => setDeleteTarget(null)}>취소</button><button type="button" className="danger" onClick={remove}>삭제</button></div></section></div>}
  </section>;
}
