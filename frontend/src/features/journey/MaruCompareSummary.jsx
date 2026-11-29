import React from "react";
import maruImage from "../../assets/maru-guide-v2.png";

/** 집 비교하기의 "마루의 비교 요약". comparison은 compareHomes()의 결과 */
export default function MaruCompareSummary({ comparison }) {
  if (!comparison?.count) return null;
  if (comparison.count === 1) return <p className="journey-meta">{comparison.summary}</p>;
  return (
    <section className="journey-maru-summary" aria-labelledby="maru-summary-title">
      <header>
        <img src={maruImage} alt="" />
        <div>
          <h2 id="maru-summary-title">마루의 비교 요약</h2>
          <p>{comparison.summary}</p>
          {comparison.notes.map(note => <p key={note} className="journey-meta">{note}</p>)}
        </div>
      </header>
      <div className="journey-maru-columns">
        {comparison.perHome.map(({ home, badge, advantages }) => (
          <article key={home.id}>
            <h3>{home.title}</h3>
            <CompareBadge badge={badge} />
            {advantages.length
              ? <ul>{advantages.map(text => <li key={text}>{text}</li>)}</ul>
              : <p>{comparison.perHome.some(other => other.advantages.length)
                ? "비교한 항목에서는 다른 매물이 더 유리해요."
                : "비교한 항목에서 다른 매물과 큰 차이가 없어요."} 위치나 집 상태 같은 다른 장점이 있는지 확인해 보세요.</p>}
          </article>
        ))}
      </div>
    </section>
  );
}

export function CompareBadge({ badge }) {
  if (!badge) return null;
  return <div className="journey-badges"><span className="journey-tag" data-tone="pick">{badge}</span></div>;
}
