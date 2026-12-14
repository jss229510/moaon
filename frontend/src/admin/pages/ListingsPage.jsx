// 매물 화면을 표시합니다.
import React, { useState } from "react";

const initialListings = [
  { id: "P-0386", title: "[예시] 마포 청년 스튜디오", region: "서울 마포구", price: "500 / 45만 원", status: "검토 대기", area: "19.8㎡" },
  { id: "P-0385", title: "[예시] 관악 햇살 원룸", region: "서울 관악구", price: "300 / 38만 원", status: "검토 대기", area: "21.2㎡" },
  { id: "P-0384", title: "[예시] 성북 안심 하우스", region: "서울 성북구", price: "1,000 / 50만 원", status: "공개", area: "24.1㎡" },
  { id: "P-0383", title: "[예시] 영등포 작은집", region: "서울 영등포구", price: "500 / 42만 원", status: "반려", area: "17.5㎡" },
];

export default function ListingsPage() {
  const [listings, setListings] = useState(initialListings);
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("전체");
  const [selectedId, setSelectedId] = useState(null);
  const [action, setAction] = useState(null);
  const [reason, setReason] = useState("");
  const [message, setMessage] = useState("");
  const selected = listings.find((listing) => listing.id === selectedId);
  const filtered = listings.filter((listing) =>
    (status === "전체" || listing.status === status) &&
    [listing.id, listing.title, listing.region].some((value) => value.toLowerCase().includes(query.trim().toLowerCase()))
  );

  function confirmAction() {
    if (!selected || !action) return;
    if (action === "반려" && !reason.trim()) return;
    const nextStatus = action === "승인" ? "공개" : action === "숨김" ? "숨김" : "반려";
    setListings((current) => current.map((listing) => listing.id === selected.id ? { ...listing, status: nextStatus } : listing));
    setMessage(`${selected.id} ${action} 처리 완료 · 예시 상태`);
    setAction(null);
    setReason("");
  }

  return (
    <div className="admin-listings">
      {selected && <button className="admin-back-button" type="button" onClick={() => setSelectedId(null)}>매물 목록</button>}
      <p className="admin-notice">예시 매물 · 변경 사항은 새로고침하면 초기화되며 실제 저장되지 않습니다.</p>
      {!selected ? <>
      <div className="admin-member-filters">
        <label>매물 검색<input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="매물 ID, 이름 또는 지역" /></label>
        <label>상태<select value={status} onChange={(event) => setStatus(event.target.value)}>
          {["전체", "검토 대기", "공개", "반려", "숨김"].map((item) => <option key={item}>{item}</option>)}
        </select></label>
        <button type="button" onClick={() => { setQuery(""); setStatus("전체"); setSelectedId(null); }}>초기화</button>
      </div>
      {message && <p className="admin-notice" role="status">{message}</p>}
      <div className="admin-listing-list">
        <section className="admin-card admin-audit-card">
          <h2>매물 목록 <small>검색 결과 {filtered.length}건 · 예시</small></h2>
          {filtered.length === 0 ? <p>조건에 맞는 매물이 없습니다.</p> : <div className="admin-table-wrap"><table>
            <thead><tr><th>매물 ID</th><th>매물명</th><th>지역</th><th>보증금 / 월세</th><th>상태</th></tr></thead>
            <tbody>{filtered.map((listing) => <tr key={listing.id} className={selectedId === listing.id ? "is-selected" : ""}>
              <td><button type="button" onClick={() => { setSelectedId(listing.id); setMessage(""); }}>{listing.id}</button></td>
              <td>{listing.title}</td><td>{listing.region}</td><td>{listing.price}</td><td>{listing.status}</td>
            </tr>)}</tbody>
          </table></div>}
        </section>
      </div></> : <div className="admin-listing-detail-grid">
        <section className="admin-card admin-member-detail">
          <h2>{selected.title}</h2><dl>
            <dt>매물 ID</dt><dd>{selected.id}</dd><dt>매물명</dt><dd>{selected.title}</dd>
            <dt>지역</dt><dd>{selected.region}</dd><dt>보증금 / 월세</dt><dd>{selected.price}</dd>
            <dt>면적</dt><dd>{selected.area}</dd><dt>상태</dt><dd>{selected.status}</dd>
          </dl><div className="admin-attachment">첨부 자료 · 예시 파일<br /><small>실제 파일은 연결되지 않았습니다.</small></div>
        </section>
        <section className="admin-card admin-member-detail"><h2>검토 및 노출 관리</h2>
          <p>내용을 확인한 뒤 처리해 주세요. 화면에만 반영되고 실제 저장되지 않습니다.</p><div className="admin-listing-actions">
            {selected.status !== "공개" && <button type="button" onClick={() => setAction("승인")}>승인</button>}
            {selected.status !== "반려" && <button type="button" onClick={() => setAction("반려")}>반려</button>}
            {selected.status !== "숨김" && <button type="button" onClick={() => setAction("숨김")}>숨김</button>}
          </div><p>현재 상태: {selected.status} · 예시</p>
        </section>
      </div>}
      {action && selected && <div className="admin-dialog-backdrop"><div className="admin-card admin-dialog" role="dialog" aria-modal="true" aria-labelledby="listing-action-title">
        <h2 id="listing-action-title">매물 {action} 확인</h2>
        <p>{selected.title} · 실제 데이터는 변경되지 않습니다.</p>
        {action === "반려" && <label>반려 사유<textarea value={reason} onChange={(event) => setReason(event.target.value)} placeholder="반려 사유를 입력하세요" /></label>}
        <div className="admin-listing-actions"><button type="button" onClick={() => { setAction(null); setReason(""); }}>취소</button>
          <button type="button" disabled={action === "반려" && !reason.trim()} onClick={confirmAction}>{action}</button></div>
      </div></div>}
    </div>
  );
}
