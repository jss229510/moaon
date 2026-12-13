// 대시보드 화면을 표시합니다.
import React from "react";

const metrics = [
  { label: "전체 회원", value: "1,248", detail: "지난 30일 +86명" },
  { label: "등록 매물", value: "386", detail: "공개 중 312건" },
  { label: "심사 대기", value: "12", detail: "우선 검토 3건" },
  { label: "오늘 운영 작업", value: "24", detail: "성공 23건 · 실패 1건" },
];

const pendingReviews = [
  { title: "마포 청년 스튜디오", type: "매물 정보 검증", time: "10분 전" },
  { title: "입주 자격 확인", type: "입주 자격 검증", time: "1시간 전" },
  { title: "관악 햇살 원룸", type: "매물 정보 검증", time: "어제" },
];

export default function DashboardPage({ onOpenReviews, onOpenAudit }) {
  return (
    <div className="admin-dashboard">
      <p className="admin-notice">예시 데이터 · 모든 수치와 활동은 가상 정보입니다.</p>
      <div className="admin-metrics">
        {metrics.map((metric) => (
          <section className="admin-card admin-metric" key={metric.label}>
            <span>{metric.label}</span>
            <strong>{metric.value}</strong>
            <small>{metric.detail} · 예시</small>
          </section>
        ))}
      </div>
      <div className="admin-dashboard-grid">
        <section className="admin-card">
          <div className="admin-section-heading">
            <h2>검토가 필요한 항목</h2>
            <button type="button" onClick={onOpenReviews}>전체 보기</button>
          </div>
          <ul className="admin-review-list">
            {pendingReviews.map((review) => (
              <li key={review.title}>
                <div><strong>[예시] {review.title}</strong><small>{review.type} · {review.time}</small></div>
                <button type="button" onClick={onOpenReviews}>상세 보기</button>
              </li>
            ))}
          </ul>
        </section>
        <section className="admin-card">
          <div className="admin-section-heading"><h2>데이터 동기화</h2><span className="admin-status">정상 · 예시</span></div>
          <p>최근 완료: 2026.12.06 09:00 · 예시</p>
          <p>시설 데이터 1,524건 · 지역 25개 · 예시</p>
          <button type="button" onClick={onOpenAudit}>실행 이력 확인</button>
        </section>
      </div>
      <section className="admin-card admin-activity">
        <div className="admin-section-heading"><h2>최근 운영 활동</h2><button type="button" onClick={onOpenAudit}>감사 로그 보기</button></div>
        <p>10:42 매물 승인 · 10:18 시설 정보 수정 · 09:00 시설 동기화 완료 · 모두 예시</p>
      </section>
    </div>
  );
}
