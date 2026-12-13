// 관리자 앱 컴포넌트를 표시합니다.
import React, { useState } from "react";
import "./admin.css";
import DashboardPage from "./pages/DashboardPage";
import MembersPage from "./pages/MembersPage";
import ListingsPage from "./pages/ListingsPage";
import FacilitiesPage from "./pages/FacilitiesPage";
import ReviewsPage from "./pages/ReviewsPage";
import StatisticsPage from "./pages/StatisticsPage";
import SystemPage from "./pages/SystemPage";
import AuditPage from "./pages/AuditPage";
import AccountPage from "./pages/AccountPage";
import AdminLoginPage from "./pages/AdminLoginPage";

const sections = [
  { id: "dashboard", label: "대시보드", description: "운영 현황을 한눈에 확인하고 필요한 업무로 이동하세요." },
  { id: "members", label: "회원 관리", description: "회원 상태와 이용 정보를 확인합니다. 개인정보는 일부 마스킹됩니다." },
  { id: "listings", label: "매물 관리", description: "등록 요청된 예시 매물의 정보와 검토 상태를 관리합니다." },
  { id: "facilities", label: "지역·시설 데이터", description: "지역별 생활 시설과 데이터 품질을 관리합니다." },
  { id: "reviews", label: "심사·검증", description: "제출 정보를 검토하고 승인 또는 반려 사유를 남깁니다." },
  { id: "statistics", label: "통계", description: "회원·매물·심사 추이와 지역별 분포를 확인합니다." },
  { id: "system", label: "시스템 운영", description: "동기화·배치 작업의 상태와 최근 실행 이력을 확인합니다." },
  { id: "audit", label: "감사 로그", description: "운영 작업과 변경 이력을 검색하고 확인합니다." },
  { id: "account", label: "내 계정 관리", description: "최초 생성된 단일 관리자 계정의 보안 정보를 관리합니다." },
];

export default function AdminApp() {
  const [adminSession, setAdminSession] = useState(null);
  const [activeSection, setActiveSection] = useState("dashboard");
  const selected = sections.find((section) => section.id === activeSection);

  if (!adminSession) return <AdminLoginPage onLogin={setAdminSession} />;

  return (
    <div className="admin-app">
      <aside className="admin-sidebar" aria-label="관리자 메뉴">
        <div className="admin-brand"><strong>MOA:ON</strong><span>청년 주거 · 관리자 콘솔</span><small>WORKSPACE</small></div>
        <nav>
          {sections.map((section) => (
            <button
              key={section.id}
              type="button"
              aria-current={activeSection === section.id ? "page" : undefined}
              onClick={() => setActiveSection(section.id)}
            >
              {section.label}
            </button>
          ))}
        </nav>
        <div className="admin-sidebar-account"><strong>단일 관리자 계정</strong><p>최초 생성 계정 1개로 운영합니다.<br />초대 및 역할 설정은 제공하지 않습니다.</p><button type="button" onClick={() => setActiveSection("account")}>내 계정 확인</button></div>
      </aside>
      <main className="admin-content">
        <header>
          <span>관리자 콘솔 / {selected.label}</span>
          <span>예시 데이터 &nbsp; | &nbsp; 실제 서비스 연결 없음</span>
        </header>
        <h1>{selected.label}</h1>
        <p className="admin-page-description">{selected.description}</p>
        {activeSection === "dashboard" ? (
          <DashboardPage
            onOpenReviews={() => setActiveSection("reviews")}
            onOpenAudit={() => setActiveSection("audit")}
          />
        ) : activeSection === "members" ? (
          <MembersPage />
        ) : activeSection === "listings" ? (
          <ListingsPage />
        ) : activeSection === "facilities" ? (
          <FacilitiesPage />
        ) : activeSection === "reviews" ? (
          <ReviewsPage />
        ) : activeSection === "statistics" ? (
          <StatisticsPage />
        ) : activeSection === "system" ? (
          <SystemPage />
        ) : activeSection === "audit" ? (
          <AuditPage />
        ) : activeSection === "account" ? (
          <AccountPage onLogout={() => {
            const token = adminSession.token;
            setAdminSession(null);
            setActiveSection("dashboard");
            fetch("/api/admin/logout", { method: "POST", headers: { Authorization: `Bearer ${token}` } }).catch(() => undefined);
          }} />
        ) : (
          <p>이 화면의 상세 기능은 다음 파일에서 연결합니다.</p>
        )}
      </main>
    </div>
  );
}
