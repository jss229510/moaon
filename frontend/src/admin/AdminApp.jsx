// 관리자 앱 컴포넌트를 표시합니다.
import React, { useEffect, useRef, useState } from "react";
import Skeleton from "../components/Skeleton";
import "./admin.css";
import DashboardPage from "./pages/DashboardPage";
import AdminLoginPage from "./pages/AdminLoginPage";

const sections = [
  { id: "dashboard", label: "운영 현황" },
  { id: "inquiries", label: "고객 문의" },
];

const inquiryStatuses = { RECEIVED: "접수", ANSWERED: "답변 완료" };
const inquiryDateFormat = new Intl.DateTimeFormat("ko-KR", {
  dateStyle: "short", timeStyle: "short", timeZone: "Asia/Seoul",
});

async function fetchInquiryPage(token, { status, page }, signal) {
  const params = new URLSearchParams({ status, page: String(page), size: "20" });
  const response = await fetch(`/api/admin/inquiries?${params}`, {
    headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
    signal,
  });
  if (response.status === 401) throw new Error("관리자 인증이 만료되었어요. 로그아웃 후 다시 로그인해 주세요.");
  if (response.status === 403) throw new Error("고객 문의를 조회할 권한이 없어요.");
  if (!response.ok) throw new Error("문의를 불러오지 못했어요. 잠시 후 다시 시도해 주세요.");
  const data = await response.json();
  if (!Array.isArray(data?.content) || data.page?.number !== page
      || !Number.isInteger(data.page.totalPages) || !Number.isInteger(data.page.totalElements)) {
    throw new Error("문의 목록 응답 형식이 올바르지 않아요.");
  }
  return data;
}

function CustomerInquiries({ token }) {
  const [query, setQuery] = useState({ status: "RECEIVED", page: 0 });
  const [result, setResult] = useState(null);
  const [selectedInquiry, setSelectedInquiry] = useState(null);
  const detailDialog = useRef(null);
  const current = result?.query === query ? result : null;
  const data = current?.data;
  const statusLabel = inquiryStatuses[query.status];

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const data = await fetchInquiryPage(token, query, controller.signal);
        if (controller.signal.aborted) return;
        const lastPage = Math.max(0, data.page.totalPages - 1);
        if (query.page > lastPage) {
          setQuery(active => active === query ? { ...query, page: lastPage } : active);
          return;
        }
        setResult({ query, data });
      } catch (error) {
        if (controller.signal.aborted) return;
        const message = error instanceof TypeError ? "서버에 연결할 수 없어요. 연결 상태를 확인해 주세요."
          : error instanceof SyntaxError ? "문의 목록 응답 형식이 올바르지 않아요." : error.message;
        setResult({ query, error: message });
      }
    }
    load();
    return () => controller.abort();
  }, [token, query]);

  function openDetail(inquiry) {
    setSelectedInquiry(inquiry);
    detailDialog.current.showModal();
  }

  return (
    <div>
      <div className="admin-period-picker" role="group" aria-label="문의 상태">
        <div>{Object.entries(inquiryStatuses).map(([status, label]) => (
          <button key={status} type="button" aria-pressed={query.status === status}
            onClick={() => { if (status !== query.status) setQuery({ status, page: 0 }); }}>
            {label}
          </button>
        ))}</div>
      </div>
      <section className="admin-card admin-audit-card" aria-label={`${statusLabel} 문의 목록`} aria-busy={!current}>
        <h2>{statusLabel} 문의 {data && <small>총 {data.page.totalElements}건</small>}</h2>
        {!current && <Skeleton variant="inquiry" label="문의를 불러오는 중이에요." count={5} />}
        {current?.error && <div className="admin-member-filters">
          <span role="alert">{current.error}</span>
          <button type="button" onClick={() => setQuery({ ...query })}>다시 시도</button>
        </div>}
        {data && (data.content.length === 0 ? <p>{statusLabel} 상태의 문의가 없어요.</p> : <>
          <div className="admin-table-wrap">
            <table aria-label={`${statusLabel} 문의`}>
              <thead><tr><th scope="col">접수일시</th><th scope="col">유형</th><th scope="col">문의 내용</th>
                {query.status === "ANSWERED" && <th scope="col">답변</th>}
              </tr></thead>
              <tbody>{data.content.map(inquiry => (
                <tr key={inquiry.id}>
                  <td><time dateTime={inquiry.createdAt}>{inquiryDateFormat.format(new Date(inquiry.createdAt))}</time></td>
                  <td>{inquiry.inquiryType}</td>
                  <td style={{ overflowWrap: "anywhere" }}>
                    <button type="button" aria-haspopup="dialog" onClick={() => openDetail(inquiry)}
                      className="line-clamp-2 text-left underline underline-offset-2">
                      {inquiry.content}
                    </button>
                  </td>
                  {query.status === "ANSWERED" && <td style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{inquiry.answer || "—"}</td>}
                </tr>
              ))}</tbody>
            </table>
          </div>
          <nav className="admin-member-filters" aria-label="문의 페이지">
            <button type="button" disabled={query.page === 0}
              onClick={() => setQuery({ ...query, page: query.page - 1 })}>이전</button>
            <span aria-live="polite">{query.page + 1} / {data.page.totalPages} 페이지</span>
            <button type="button" disabled={query.page + 1 >= data.page.totalPages}
              onClick={() => setQuery({ ...query, page: query.page + 1 })}>다음</button>
          </nav>
        </>)}
      </section>
      <dialog ref={detailDialog} aria-labelledby="admin-inquiry-detail-title"
        className="admin-card admin-dialog admin-member-detail backdrop:bg-black/40"
        onClose={() => setSelectedInquiry(null)}>
        <h2 id="admin-inquiry-detail-title">문의 상세</h2>
        {selectedInquiry && <dl>
          <dt>문의 번호</dt><dd>{selectedInquiry.id}</dd>
          <dt>상태</dt><dd>{inquiryStatuses[selectedInquiry.status]}</dd>
          <dt>유형</dt><dd>{selectedInquiry.inquiryType}</dd>
          <dt>접수일시</dt><dd><time dateTime={selectedInquiry.createdAt}>
            {inquiryDateFormat.format(new Date(selectedInquiry.createdAt))}
          </time></dd>
          <dt>문의 내용</dt><dd className="whitespace-pre-wrap [overflow-wrap:anywhere]">{selectedInquiry.content}</dd>
          <dt>답변</dt><dd className="whitespace-pre-wrap [overflow-wrap:anywhere]">
            {selectedInquiry.answer || (selectedInquiry.status === "RECEIVED"
              ? "아직 답변이 등록되지 않았어요." : "등록된 답변 내용을 확인할 수 없어요.")}
          </dd>
        </dl>}
        <form method="dialog" className="admin-listing-actions">
          <button type="submit">닫기</button>
        </form>
      </dialog>
    </div>
  );
}

export default function AdminApp() {
  const [adminSession, setAdminSession] = useState(null);
  const [activeSection, setActiveSection] = useState("dashboard");
  const selected = sections.find((section) => section.id === activeSection) ?? sections[0];

  if (!adminSession) return <AdminLoginPage onLogin={setAdminSession} />;

  function logout() {
    const token = adminSession.token;
    setAdminSession(null);
    setActiveSection("dashboard");
    fetch("/api/admin/logout", { method: "POST", headers: { Authorization: `Bearer ${token}` } }).catch(() => undefined);
  }

  return (
    <div className="admin-app">
      <aside className="admin-sidebar" aria-label="관리자 메뉴">
        <div className="admin-brand"><strong>MOA:ON</strong><span>청년 주거 · 관리자 콘솔</span><small>WORKSPACE</small></div>
        <nav>
          {sections.map((section) => (
            <button
              key={section.id}
              type="button"
              aria-current={selected.id === section.id ? "page" : undefined}
              onClick={() => setActiveSection(section.id)}
            >
              {section.label}
            </button>
          ))}
        </nav>
        <div className="admin-sidebar-account">
          <strong>{adminSession.loginId}</strong>
          <button type="button" onClick={logout}>로그아웃</button>
        </div>
      </aside>
      <main className="admin-content">
        <header>
          <span>관리자 콘솔 / {selected.label}</span>
        </header>
        <h1>{selected.label}</h1>
        {selected.id === "dashboard" ? (
          <DashboardPage />
        ) : (
          <CustomerInquiries token={adminSession.token} />
        )}
      </main>
    </div>
  );
}
