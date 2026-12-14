// 검토 화면을 표시합니다.
import React, { useState } from "react";

const initialItems = [
  { id: "V-024", type: "매물 정보", target: "[예시] 마포 청년 스튜디오", detail: "주소·가격·면적·설명 확인", status: "대기" },
  { id: "V-023", type: "매물 정보", target: "[예시] 관악 햇살 원룸", detail: "주소·가격·면적·설명 확인", status: "대기" },
  { id: "V-022", type: "입주 자격", target: "[예시] 김*은", detail: "신청 정보·제출 문서 확인", status: "대기" },
];

export default function ReviewsPage() {
  const [items, setItems] = useState(initialItems);
  const [tab, setTab] = useState("매물 정보");
  const [selectedId, setSelectedId] = useState(null);
  const [action, setAction] = useState(null);
  const [reason, setReason] = useState("");
  const selected = items.find((item) => item.id === selectedId);
  const visible = items.filter((item) => item.type === tab);

  function confirm() {
    if (!selected || !action || (action === "반려" && !reason.trim())) return;
    setItems((current) => current.map((item) => item.id === selected.id ? { ...item, status: action } : item));
    setAction(null);
    setReason("");
  }

  return <div>
    <p className="admin-notice">예시 심사 데이터 · 실제 서류나 판정 결과는 연결되지 않았습니다.</p>
    <div className="admin-tabs" role="tablist" aria-label="심사 유형">
      {["매물 정보", "입주 자격"].map((item) => <button key={item} type="button" role="tab" aria-selected={tab === item} onClick={() => { setTab(item); setSelectedId(null); }}>{item} 검증</button>)}
    </div>
    {selected && <button className="admin-back-button" type="button" onClick={() => setSelectedId(null)}>심사 목록</button>}
    {!selected ? <section className="admin-card admin-audit-card"><h2>{tab} 검증 목록</h2><div className="admin-table-wrap"><table>
        <thead><tr><th>심사 ID</th><th>대상</th><th>상태</th></tr></thead>
        <tbody>{visible.map((item) => <tr key={item.id} className={selectedId === item.id ? "is-selected" : ""}>
          <td><button type="button" onClick={() => setSelectedId(item.id)}>{item.id}</button></td><td>{item.target}</td><td>{item.status}</td>
        </tr>)}</tbody>
      </table></div></section> : <div className="admin-listing-detail-grid">
      <section className="admin-card admin-member-detail"><h2>{selected.target}</h2>
        <dl><dt>심사 ID</dt><dd>{selected.id}</dd><dt>대상</dt><dd>{selected.target}</dd><dt>확인 항목</dt><dd>{selected.detail}</dd><dt>상태</dt><dd>{selected.status}</dd></dl>
        <div className="admin-attachment">제출 자료 · 예시<br /><small>실제 문서는 연결되지 않았습니다.</small></div>
      </section><section className="admin-card admin-member-detail"><h2>검토 결과</h2><p>확인 항목을 검토한 뒤 승인·반려를 선택해 주세요.</p>
        <div className="admin-listing-actions"><button type="button" onClick={() => setAction("승인")}>승인</button><button type="button" onClick={() => setAction("반려")}>반려</button></div>
      </section></div>}
    {action && selected && <div className="admin-dialog-backdrop"><div className="admin-card admin-dialog" role="dialog" aria-modal="true" aria-labelledby="review-dialog-title">
      <h2 id="review-dialog-title">{action} 확인</h2><p>{selected.id} · 실제 심사 결과는 변경되지 않습니다.</p>
      {action === "반려" && <label>반려 사유<textarea value={reason} onChange={(event) => setReason(event.target.value)} /></label>}
      <div className="admin-listing-actions"><button type="button" onClick={() => setAction(null)}>취소</button><button type="button" disabled={action === "반려" && !reason.trim()} onClick={confirm}>{action}</button></div>
    </div></div>}
  </div>;
}
