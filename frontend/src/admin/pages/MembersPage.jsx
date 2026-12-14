// 회원 화면을 표시합니다.
import React, { useState } from "react";

const members = [
  { id: "U-1042", name: "김*은", email: "ki***@example.com", status: "활성", joined: "2026.12.04", reviews: "입주 자격 검토 대기" },
  { id: "U-1041", name: "박*준", email: "pa***@example.com", status: "활성", joined: "2026.12.03", reviews: "검토 내역 없음" },
  { id: "U-1040", name: "이*서", email: "le***@example.com", status: "제한", joined: "2026.12.02", reviews: "입주 자격 반려" },
  { id: "U-1039", name: "정*민", email: "ju***@example.com", status: "탈퇴", joined: "2026.11.29", reviews: "검토 내역 없음" },
];

export default function MembersPage() {
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("전체");
  const [selectedId, setSelectedId] = useState(null);
  const filtered = members.filter((member) =>
    (status === "전체" || member.status === status) &&
    [member.id, member.name, member.email].some((value) => value.toLowerCase().includes(query.trim().toLowerCase()))
  );
  const selected = members.find((member) => member.id === selectedId);

  return (
    <div className="admin-members">
      <p className="admin-notice">예시 회원 · 실제 계정 정보가 아닙니다.</p>
      <div className="admin-member-filters">
        <label>회원 검색
          <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="회원 ID, 이름 또는 이메일" />
        </label>
        <label>상태
          <select value={status} onChange={(event) => setStatus(event.target.value)}>
            {["전체", "활성", "제한", "탈퇴"].map((item) => <option key={item}>{item}</option>)}
          </select>
        </label>
        <button type="button" onClick={() => { setQuery(""); setStatus("전체"); setSelectedId(null); }}>초기화</button>
      </div>
      <div className="admin-member-grid">
        <section className="admin-card">
          <h2>회원 목록 <small>검색 결과 {filtered.length}명 · 예시</small></h2>
          {filtered.length === 0 ? <p>조건에 맞는 회원이 없습니다.</p> : (
            <div className="admin-table-wrap">
              <table>
                <thead><tr><th>회원 ID</th><th>이름</th><th>이메일</th><th>상태</th><th>가입일</th></tr></thead>
                <tbody>{filtered.map((member) => (
                  <tr key={member.id} className={selectedId === member.id ? "is-selected" : ""}>
                    <td><button type="button" onClick={() => setSelectedId(member.id)}>{member.id}</button></td>
                    <td>{member.name}</td><td>{member.email}</td><td>{member.status}</td><td>{member.joined}</td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          )}
        </section>
        <section className="admin-card admin-member-detail">
          <h2>회원 상세</h2>
          {selected ? <dl>
            <dt>회원 ID</dt><dd>{selected.id}</dd>
            <dt>이름</dt><dd>{selected.name}</dd>
            <dt>이메일</dt><dd>{selected.email}</dd>
            <dt>상태</dt><dd>{selected.status}</dd>
            <dt>가입일</dt><dd>{selected.joined}</dd>
            <dt>심사 현황</dt><dd>{selected.reviews}</dd>
          </dl> : <p>목록에서 회원 ID를 선택해 상세를 확인하세요.</p>}
        </section>
      </div>
    </div>
  );
}
