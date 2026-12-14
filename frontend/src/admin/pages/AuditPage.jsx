// 감사 로그 화면을 표시합니다.
import React, { useState } from "react";

const entries = [
  { time: "2026.12.06 10:42", action: "매물 승인", target: "P-0384", result: "성공" },
  { time: "2026.12.06 10:18", action: "시설 수정", target: "F-101", result: "성공" },
  { time: "2026.12.06 09:00", action: "시설 동기화", target: "시스템", result: "성공" },
  { time: "2026.12.05 16:20", action: "매물 반려", target: "P-0383", result: "성공" },
];

export default function AuditPage() {
  const [query, setQuery] = useState("");
  const [result, setResult] = useState("전체");
  const filtered = entries.filter((entry) => (result === "전체" || entry.result === result) && [entry.action, entry.target].some((value) => value.toLowerCase().includes(query.trim().toLowerCase())));
  return <div>
    <p className="admin-notice">예시 감사 로그 · 다른 화면의 조작과 연동되지 않으며 실제 기록이 아닙니다.</p>
    <div className="admin-member-filters"><label>작업·대상 검색<input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="작업명 또는 대상 ID" /></label>
      <label>작업 결과<select value={result} onChange={(event) => setResult(event.target.value)}><option>전체</option><option>성공</option><option>실패</option></select></label>
      <button type="button" onClick={() => { setQuery(""); setResult("전체"); }}>초기화</button></div>
    <section className="admin-card admin-audit-card"><h2>변경 이력 <small>{filtered.length}건 · 예시</small></h2>
      {filtered.length === 0 ? <p>조건에 맞는 이력이 없습니다.</p> : <div className="admin-table-wrap"><table>
        <thead><tr><th>일시</th><th>작업</th><th>대상</th><th>결과</th></tr></thead>
        <tbody>{filtered.map((entry) => <tr key={`${entry.time}-${entry.target}`}><td>{entry.time}</td><td>{entry.action}</td><td>{entry.target}</td><td>{entry.result}</td></tr>)}</tbody>
      </table></div>}
    </section>
    <section className="admin-card admin-activity"><strong>이력은 조회 전용입니다.</strong><p>실제 서비스에서는 변경 전후 값과 수행자 정보를 검증된 관리자 작업에만 기록합니다.</p></section>
  </div>;
}
