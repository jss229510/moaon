// 통계 화면을 표시합니다.
import React, { useState } from "react";

const datasets = {
  "최근 30일": { labels: ["11/7", "11/12", "11/17", "11/22", "11/27", "12/2"], members: [10, 12, 14, 15, 16, 19], listings: [5, 6, 7, 8, 7, 9], reviews: [6, 6, 5, 7, 7, 7], regions: [14, 12, 8, 8] },
  "최근 6개월": { labels: ["7월", "8월", "9월", "10월", "11월", "12월"], members: [42, 48, 53, 61, 72, 86], listings: [19, 24, 27, 31, 36, 42], reviews: [17, 21, 24, 29, 31, 34], regions: [46, 38, 25, 22] },
};

function TrendCard({ title, values, labels, tone }) {
  const maximum = Math.max(...values);
  return <section className="admin-card admin-trend-card">
    <h2>{title}</h2><p>기간별 건수 변화 · 예시</p>
    <div className="admin-trend-bars" aria-label={`${title} 예시 차트`}>
      {values.map((value, index) => <div className="admin-trend-column" key={labels[index]}>
        <strong>{value}</strong><div className={`admin-trend-bar ${tone}`} style={{ height: `${Math.max(18, value / maximum * 100)}%` }} /><small>{labels[index]}</small>
      </div>)}
    </div>
  </section>;
}

export default function StatisticsPage() {
  const [period, setPeriod] = useState("최근 30일");
  const data = datasets[period];
  const regionNames = ["마포구", "관악구", "성북구", "기타 지역"];
  const total = data.regions.reduce((sum, count) => sum + count, 0);
  return <div className="admin-statistics">
    <p className="admin-notice">예시 데이터 · 모든 통계·수치는 가상이며 실제 운영 성과가 아닙니다.</p>
    <div className="admin-period-picker"><span>조회 기간</span><div>
      {Object.keys(datasets).map((item) => <button key={item} type="button" aria-pressed={period === item} onClick={() => setPeriod(item)}>{item}</button>)}
    </div></div>
    <div className="admin-trend-grid">
      <TrendCard title="회원 가입 추이" values={data.members} labels={data.labels} tone="members" />
      <TrendCard title="매물 등록 추이" values={data.listings} labels={data.labels} tone="listings" />
      <TrendCard title="심사 완료 추이" values={data.reviews} labels={data.labels} tone="reviews" />
    </div>
    <section className="admin-card admin-region-chart"><h2>조회 기간 내 등록 매물</h2><div className="admin-region-layout">
      <div className="admin-region-bars">{data.regions.map((count, index) => <div className="admin-region-row" key={regionNames[index]}>
        <span>{regionNames[index]}</span><div><i style={{ width: `${count / Math.max(...data.regions) * 100}%` }} /></div><strong>{count}건</strong><small>{(count / total * 100).toFixed(1)}%</small>
      </div>)}</div>
      <div className="admin-region-total"><span>조회 기간 내 등록 매물</span><strong>{total}건</strong><small>{period} · 예시 데이터</small></div>
    </div></section>
  </div>;
}
