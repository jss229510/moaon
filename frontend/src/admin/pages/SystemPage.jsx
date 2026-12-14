// 시스템 화면을 표시합니다.
import React, { useState } from "react";

const jobs = ["시설 데이터 동기화", "지역 데이터 점검", "통계 집계"];

export default function SystemPage() {
  const [selectedJob, setSelectedJob] = useState(null);
  const [history, setHistory] = useState(["09:00 시설 데이터 동기화 완료 · 예시", "08:30 지역 데이터 점검 완료 · 예시"]);
  return <div>
    <p className="admin-notice">예시 시스템 상태 · 버튼을 눌러도 서버 작업은 실행되지 않습니다.</p>
    <div className="admin-system-grid">{jobs.map((job) => <section className="admin-card admin-system-job" key={job}>
      <h2>{job}</h2><span className="admin-status">정상 · 예시</span><p>최근 완료: 2026.12.06 09:00 · 예시</p>
      <button type="button" onClick={() => setSelectedJob(job)}>수동 실행 경로</button>
    </section>)}</div>
    <section className="admin-card admin-activity admin-audit-card"><h2>최근 실행 이력</h2><div className="admin-table-wrap"><table>
      <thead><tr><th>작업</th><th>실행 내용</th><th>결과</th></tr></thead>
      <tbody>{history.map((entry) => <tr key={entry}><td>{entry.includes("시설") ? "시설 데이터 동기화" : "지역 데이터 점검"}</td><td>{entry}</td><td>완료</td></tr>)}</tbody>
    </table></div></section>
    {selectedJob && <div className="admin-dialog-backdrop"><div className="admin-card admin-dialog" role="dialog" aria-modal="true" aria-labelledby="job-dialog-title">
      <h2 id="job-dialog-title">재실행 확인</h2><p>{selectedJob} · 화면에 이력만 추가됩니다.</p>
      <div className="admin-listing-actions"><button type="button" onClick={() => setSelectedJob(null)}>취소</button>
        <button type="button" onClick={() => { setHistory((current) => [`방금 ${selectedJob} 완료 · 예시`, ...current]); setSelectedJob(null); }}>실행</button></div>
    </div></div>}
  </div>;
}
