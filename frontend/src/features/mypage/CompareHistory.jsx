// 마이페이지 "비교 기록" 화면입니다.
import React, { useState } from "react";
import { FaChartBar, FaMagic, FaMapMarkerAlt, FaRegImage } from "react-icons/fa";
import MyEmptyState from "./MyEmptyState";
import { formatViewedAt } from "./marketDisplay";
import { formatManwon } from "../../data/mapListingData";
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
    return summary;
  }

  if (lowestCost) return [
    `월 고정비 기준으로는 ${lowestCost.title}이(가) 가장 합리적인 선택이에요.`,
    ...(largestArea && largestArea.title !== lowestCost.title ? [`넓은 면적이 우선이면 ${largestArea.title}도 함께 확인하세요.`] : []),
  ];
  return [`넓은 면적이 중요하면 ${largestArea.title}을(를) 먼저 확인하세요.`];
}

const manwon = (value) => `${formatManwon(value)}원`;
const compareRows = [
  { key: "deposit", label: "보증금", format: manwon, better: "low", badge: "최저" },
  { key: "rent", label: "월세", format: manwon, better: "low", badge: "최저" },
  { key: "maintenance", label: "관리비", format: manwon, better: "low", badge: "최저" },
  { key: "area", label: "전용면적", format: (value) => `${value}㎡`, better: "high", badge: "최대" },
  { key: "roomType", label: "방 구조", format: (value) => value },
  { key: "score", label: "추천 점수", format: (value) => `${value}점`, better: "high", badge: "최고" },
];
const hasValue = (value) => value !== null && value !== undefined && value !== "";

// 모든 매물에 값이 있고 서로 다를 때만 가장 유리한 값을 표시합니다.
function bestOf(row, properties) {
  const values = properties.map((property) => property[row.key]);
  if (!row.better || !values.every(Number.isFinite) || new Set(values).size < 2) return null;
  return row.better === "low" ? Math.min(...values) : Math.max(...values);
}

function PropertyPhoto({ property }) {
  const [failed, setFailed] = useState(false);
  return <div className="compare-property-photo">
    {property.image && !failed
      ? <img src={property.image} alt={`${property.title} 사진`} loading="lazy" onError={() => setFailed(true)} />
      : <span><FaRegImage aria-hidden="true" />등록된 사진이 없어요</span>}
  </div>;
}

function ComparisonCard({ item, onDelete }) {
  // 예전 기록처럼 어느 매물에도 값이 없는 항목은 줄을 만들지 않습니다.
  const rows = compareRows
    .filter((row) => item.properties.some((property) => hasValue(property[row.key])))
    .map((row) => ({ ...row, best: bestOf(row, item.properties) }));
  const summary = getComparisonSummary(item.properties)
    ?? ["이전 비교 기록에는 요약에 필요한 수치가 없어요. 새로 비교하면 비용·면적·추천 점수 요약을 확인할 수 있어요."];
  return <article className="compare-history-card" aria-label={`${item.regions.join(", ")} 비교`}>
    <div className="compare-history-top">
      <span className="compare-history-date"><b>매물 {item.properties.length}개 비교</b>{formatViewedAt(item.comparedAt)}</span>
      <div className="compare-history-actions"><button type="button" onClick={onDelete}>삭제</button></div>
    </div>
    <div className={`compare-property-grid count-${item.properties.length}`}>
      {item.properties.map((property) => <section className="compare-property" key={property.label}>
        <PropertyPhoto property={property} />
        <div className="compare-property-body">
          {property.location && <span className="compare-property-location"><FaMapMarkerAlt aria-hidden="true" />{property.location}</span>}
          <h3>{property.title ?? property.label}</h3>
          {rows.length > 0 && <dl>
            {rows.map((row) => {
              const value = property[row.key];
              const isBest = row.best !== null && value === row.best;
              return <div key={row.key} className={isBest ? "best" : undefined}>
                <dt>{row.label}</dt>
                <dd>{isBest && <em>{row.badge}</em>}{hasValue(value) ? row.format(value) : row.key === "rent" && property.lease === "전세" ? "없음(전세)" : "미확인"}</dd>
              </div>;
            })}
          </dl>}
        </div>
      </section>)}
    </div>
    <div className="compare-history-summary">
      <strong><FaMagic aria-hidden="true" />AI 요약</strong>
      <ul>{summary.map((line) => <li key={line}>{line}</li>)}</ul>
    </div>
  </article>;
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
    <div className="compare-history-list">
      {items.map((item) => <ComparisonCard key={item.id} item={item} onDelete={() => setDeleteTarget(item)} />)}
    </div>
    {deleteTarget && <div className="compare-modal-backdrop"><section className="compare-modal"><h3>비교 기록을 삭제할까요?</h3><p>이 기록은 삭제 후 복구할 수 없어요.</p><div><button type="button" onClick={() => setDeleteTarget(null)}>취소</button><button type="button" className="danger" onClick={remove}>삭제</button></div></section></div>}
  </section>;
}
