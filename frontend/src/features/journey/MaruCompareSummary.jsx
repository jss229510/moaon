// 마루 비교 요약 컴포넌트를 표시합니다.
import React from "react";
import { LIFESTYLE_LABEL, formatManwon, formatStation } from "./compareHomes";

const numberFormat = new Intl.NumberFormat("ko-KR", { maximumFractionDigits: 1 });

/**
 * 집 비교하기의 "한눈에 비교" 카드. comparison은 compareHomes()의 결과.
 * 매물마다 핵심 수치, 추천 배지, 장점, 마루에서 고른 생활선호별 가까운 시설을 보여 준다.
 */
export default function MaruCompareSummary({ comparison }) {
  if (!comparison?.count) return null;
  if (comparison.count === 1) return <p className="journey-meta">{comparison.summary}</p>;
  const preferences = comparison.preferences ?? [];
  return (
    <section className="journey-maru-summary" aria-labelledby="journey-compare-glance-title">
      <header className="journey-compare-glance-head">
        <h2 id="journey-compare-glance-title">한눈에 비교</h2>
        {preferences.length > 0 && <p className="journey-meta">
          생활선호 기준 · {preferences.map((item, index) => (index + 1) + "순위 " + item.label).join(" · ")}
        </p>}
        {comparison.notes.map(note => <p key={note} className="journey-meta">{note}</p>)}
      </header>
      <div className="journey-maru-columns">
        {comparison.perHome.map(({ home, metrics, badge, lifestyleBadge, advantages, lifestyle = [] }) => (
          <article key={home.id}>
            <h3>{home.title}</h3>
            <CompareBadge badge={badge} extra={lifestyleBadge} />
            <ul className="journey-glance-facts" aria-label={home.title + " 핵심 수치"}>
              <li><span>월 고정</span><b>{metrics.monthly.total == null ? "정보 없음" : "월 " + formatManwon(metrics.monthly.total)}</b></li>
              <li><span>초기 자금</span><b>{formatManwon(metrics.initial.total)}</b></li>
              <li><span>역</span><b>{formatStation(metrics.station)}</b></li>
              <li><span>면적</span><b>{metrics.area.sqm == null ? "정보 없음" : numberFormat.format(metrics.area.sqm) + "㎡"}</b></li>
            </ul>
            {advantages.length
              ? <ul>{advantages.map(text => <li key={text}>{text}</li>)}</ul>
              : <p>{comparison.perHome.some(other => other.advantages.length)
                ? "비교한 항목에서는 다른 매물이 더 유리해요."
                : "비교한 항목에서 다른 매물과 큰 차이가 없어요."} 위치나 집 상태 같은 다른 장점이 있는지 확인해 보세요.</p>}
            {lifestyle.length > 0 && <div className="journey-lifestyle">
              <h4>생활선호 비교</h4>
              <ul>
                {lifestyle.map(item => (
                  <li key={item.key} data-status={item.status}>
                    <span className="journey-lifestyle-name"><small>{item.rank}순위</small> {item.label}</span>
                    <span className="journey-lifestyle-value">
                      {item.status === "pending" ? "확인 중…" : item.status === "nolocation" ? "위치 정보 없음"
                        : item.minutes == null ? "1.5km 안에 없음"
                          : "도보 " + numberFormat.format(item.minutes) + "분"}
                      {LIFESTYLE_LABEL[item.status] && <em>{LIFESTYLE_LABEL[item.status]}</em>}
                    </span>
                    {item.name && <small className="journey-lifestyle-place">{item.name}</small>}
                  </li>
                ))}
              </ul>
            </div>}
          </article>
        ))}
      </div>
      {preferences.length > 0 && <p className="journey-meta">
        생활선호 도보 시간은 매물 위치에서 가장 가까운 곳까지의 직선거리로 추정했어요. 장소 검색: 카카오맵
      </p>}
    </section>
  );
}

export function CompareBadge({ badge, extra }) {
  if (!badge && !extra) return null;
  return <div className="journey-badges">
    {badge && <span className="journey-tag" data-tone="pick">{badge}</span>}
    {extra && <span className="journey-tag" data-tone="lifestyle">{extra}</span>}
  </div>;
}
