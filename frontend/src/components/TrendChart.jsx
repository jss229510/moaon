// 1년 시세 추이 그래프입니다. 홈 시세 카드와 마이페이지 대시보드가 함께 씁니다.
// nivo는 용량이 커서 그래프가 실제로 보일 때 따로 불러옵니다.
import React, { Suspense, lazy, useMemo } from "react";
import { formatTrendChange, splitTrend } from "../utils/trendSeries";
import "./Skeleton.css";
import "./TrendChart.css";

const TrendChartCanvas = lazy(() => import("./TrendChartCanvas"));

// compact: 표처럼 좁은 자리에서 축 없이 작게 그립니다.
export default function TrendChart({ values, compact = false }) {
  const trend = useMemo(() => splitTrend(values), [values]);
  if (!trend) return null;
  const last = trend.changes[trend.changes.length - 1];
  return (
    <div className={`trend-chart${compact ? " compact" : ""}`} role="img" aria-label={`최근 1년 시세 추이, 1년 전 대비 ${formatTrendChange(last)}`}>
      <Suspense fallback={<i className="sk-bar" style={{ width: "100%", height: "100%" }} />}>
        <TrendChartCanvas trend={trend} compact={compact} />
      </Suspense>
    </div>
  );
}
