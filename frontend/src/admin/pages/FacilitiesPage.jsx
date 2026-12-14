// 시설 화면을 표시합니다.
import React, { useState } from "react";

const initialFacilities = [
  { id: "F-101", name: "[예시] 청년문화센터", region: "서울 마포구", type: "문화·복지", address: "서울 마포구 예시로 12", hours: "평일 09:00–19:00" },
  { id: "F-102", name: "[예시] 생활체육관", region: "서울 관악구", type: "체육", address: "서울 관악구 예시길 8", hours: "매일 06:00–22:00" },
  { id: "F-103", name: "[예시] 공공도서관", region: "서울 성북구", type: "교육", address: "서울 성북구 예시로 24", hours: "평일 09:00–18:00" },
];

export default function FacilitiesPage() {
  const [facilities, setFacilities] = useState(initialFacilities);
  const [query, setQuery] = useState("");
  const [type, setType] = useState("전체");
  const [selectedId, setSelectedId] = useState(null);
  const [draft, setDraft] = useState(null);
  const [confirming, setConfirming] = useState(false);
  const [message, setMessage] = useState("");
  const selected = facilities.find((facility) => facility.id === selectedId);
  const filtered = facilities.filter((facility) =>
    (type === "전체" || facility.type === type) &&
    [facility.name, facility.region, facility.address].some((value) => value.toLowerCase().includes(query.trim().toLowerCase()))
  );

  function selectFacility(facility) {
    setSelectedId(facility.id);
    setDraft({ name: facility.name, type: facility.type, address: facility.address, hours: facility.hours });
    setMessage("");
  }

  function saveFacility() {
    if (!selected || !draft?.name.trim() || !draft.address.trim()) return;
    setFacilities((current) => current.map((facility) => facility.id === selected.id ? { ...facility, ...draft, name: draft.name.trim(), address: draft.address.trim() } : facility));
    setConfirming(false);
    setMessage(`${selected.id} 변경 사항을 화면에 반영했습니다.`);
  }

  return <div className="admin-facilities">
    <p className="admin-notice">예시 지역·시설 · 수정 내용은 새로고침하면 초기화됩니다.</p>
    <div className="admin-member-filters">
      <label>지역·시설 검색<input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="지역 또는 시설명" /></label>
      <label>시설 유형<select value={type} onChange={(event) => setType(event.target.value)}>
        {["전체", "문화·복지", "체육", "교육"].map((item) => <option key={item}>{item}</option>)}
      </select></label>
      <button type="button" onClick={() => { setQuery(""); setType("전체"); }}>초기화</button>
    </div>
    {message && <p className="admin-notice" role="status">{message}</p>}
    <div className="admin-member-grid">
      <section className="admin-card"><h2>시설 목록 <small>{filtered.length}건 · 예시</small></h2>
        {filtered.length === 0 ? <p>조건에 맞는 시설이 없습니다.</p> : <div className="admin-table-wrap"><table>
          <thead><tr><th>시설 ID</th><th>시설명</th><th>지역</th><th>유형</th></tr></thead>
          <tbody>{filtered.map((facility) => <tr key={facility.id} className={selectedId === facility.id ? "is-selected" : ""}>
            <td><button type="button" onClick={() => selectFacility(facility)}>{facility.id}</button></td>
            <td>{facility.name}</td><td>{facility.region}</td><td>{facility.type}</td>
          </tr>)}</tbody>
        </table></div>}
      </section>
      <section className="admin-card admin-member-detail"><h2>시설 상세·수정</h2>
        {selected && draft ? <div className="admin-facility-form">
          <p>{selected.region} · {selected.id}</p>
          <label>시설명<input value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} /></label>
          <label>유형<select value={draft.type} onChange={(event) => setDraft({ ...draft, type: event.target.value })}>
            {["문화·복지", "체육", "교육"].map((item) => <option key={item}>{item}</option>)}
          </select></label>
          <label>주소<input value={draft.address} onChange={(event) => setDraft({ ...draft, address: event.target.value })} /></label>
          <label>운영 시간<input value={draft.hours} onChange={(event) => setDraft({ ...draft, hours: event.target.value })} /></label>
          <button type="button" disabled={!draft.name.trim() || !draft.address.trim()} onClick={() => setConfirming(true)}>변경 사항 저장</button>
        </div> : <p>목록에서 시설 ID를 선택하세요.</p>}
      </section>
    </div>
    {confirming && selected && <div className="admin-dialog-backdrop"><div className="admin-card admin-dialog" role="dialog" aria-modal="true" aria-labelledby="facility-confirm-title">
      <h2 id="facility-confirm-title">시설 정보 변경 확인</h2><p>{selected.id}의 수정 내용을 화면에만 반영합니다.</p>
      <div className="admin-listing-actions"><button type="button" onClick={() => setConfirming(false)}>취소</button><button type="button" onClick={saveFacility}>저장</button></div>
    </div></div>}
  </div>;
}
