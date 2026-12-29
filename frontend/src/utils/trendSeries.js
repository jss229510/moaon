// 시세 추이(12개월)를 1년 전 대비 변동률(%)로 바꾸고, 0%를 기준으로 상승·하락 두 계열로 나눕니다.
// nivo의 "Highlighting negative values" 예제처럼 반대쪽 구간은 null로 비워 두 색이 겹치지 않게 합니다.
export function splitTrend(values) {
  if (!Array.isArray(values) || values.length < 2 || !values.every(Number.isFinite) || values[0] <= 0) return null;
  const changes = values.map((value) => (value / values[0] - 1) * 100);
  const up = [];
  const down = [];
  // 첫 달은 늘 0%이므로 바로 다음 달이 내렸으면 하락 계열에서 시작합니다.
  const isDown = (x) => changes[x] < 0 || (x === 0 && changes[1] < 0);
  changes.forEach((y, x) => {
    up.push({ x, y: isDown(x) ? null : y });
    down.push({ x, y: isDown(x) ? y : null });
    const next = changes[x + 1];
    if (next === undefined || isDown(x) === isDown(x + 1)) return;
    // 0%를 지나는 자리에 보조점을 넣어 두 선이 기준선에서 만나게 합니다(crossing 점은 화면에 표시하지 않습니다).
    const crossing = { x: x + y / (y - next), y: 0, crossing: true };
    // 값이 정확히 0%인 달은 이미 상승 계열에 있으므로 같은 점을 또 넣지 않습니다.
    if (y !== 0 && next !== 0) up.push(crossing);
    down.push(crossing);
  });
  return { changes, up, down };
}

export const trendMonthLabel = (index, length) =>
  index === length - 1 ? "현재" : index === 0 ? "1년 전" : `${length - 1 - index}개월 전`;

export const formatTrendChange = (value) => {
  const rounded = Math.round(value * 10) / 10;
  return `${rounded > 0 ? "+" : ""}${(rounded || 0).toFixed(1)}%`;
};
