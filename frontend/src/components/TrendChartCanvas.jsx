// nivo Line의 "Highlighting negative values" 예제 형식: 0% 위·아래를 다른 색 선과 옅은 면, 테두리 있는 점으로 그립니다.
import React from "react";
import { ResponsiveLine } from "@nivo/line";
import { formatTrendChange, trendMonthLabel } from "../utils/trendSeries";

const UP = "#e5484d";
const DOWN = "#3a6fdc";
const FLAT = "#6a6762";
const theme = {
  axis: { ticks: { text: { fontSize: 10, fill: "#6a6762" } } },
  grid: { line: { stroke: "#e4e3e0", strokeWidth: 1 } },
};

function TrendPoint({ size, color, borderWidth, borderColor, datum }) {
  if (datum.crossing) return null;
  return (
    <g>
      <circle fill="#fff" r={size / 2} strokeWidth={borderWidth} stroke={borderColor} />
      <circle fill={color} r={size / 5} />
    </g>
  );
}

export default function TrendChartCanvas({ trend, compact }) {
  const { changes, up, down } = trend;
  const lastIndex = changes.length - 1;
  const low = Math.min(0, ...changes);
  const high = Math.max(0, ...changes);
  const pad = (high - low) * 0.12 || 1;
  // 눈금은 0%와 실제 최고·최저만 표시합니다. 0%와 너무 가까운 값은 글자가 겹쳐서 뺍니다.
  const ticks = [low, 0, high].filter((value, index) => index === 1 || Math.abs(value) > (high - low) * 0.18);

  return (
    <ResponsiveLine
      data={[{ id: "up", data: up }, { id: "down", data: down }]}
      theme={theme}
      margin={compact ? { top: 5, right: 5, bottom: 5, left: 5 } : { top: 8, right: 14, bottom: 22, left: 40 }}
      xScale={{ type: "linear", min: 0, max: lastIndex }}
      yScale={{ type: "linear", stacked: false, min: low - pad, max: high + pad }}
      curve="monotoneX"
      colors={[low === 0 && high === 0 ? FLAT : UP, DOWN]}
      lineWidth={compact ? 1.5 : 2}
      enableArea
      areaOpacity={0.1}
      areaBaselineValue={0}
      enableGridX={false}
      gridYValues={compact ? [0] : ticks}
      axisLeft={compact ? null : { tickSize: 0, tickPadding: 6, tickValues: ticks, format: formatTrendChange }}
      axisBottom={compact ? null : { tickSize: 0, tickPadding: 8, tickValues: [0, lastIndex], format: (index) => trendMonthLabel(index, changes.length) }}
      pointSymbol={TrendPoint}
      pointSize={compact ? 5 : 8}
      pointBorderWidth={1}
      pointBorderColor={{ from: "seriesColor", modifiers: [["darker", 0.3]] }}
      useMesh
      enableCrosshair={false}
      tooltip={({ point }) => point.data.crossing ? null : (
        <div className="trend-tooltip">{trendMonthLabel(point.data.x, changes.length)}<b>{formatTrendChange(point.data.y)}</b></div>
      )}
      animate={false}
    />
  );
}
