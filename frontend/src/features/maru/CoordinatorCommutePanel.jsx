import React from "react";
import Skeleton from "../../components/Skeleton";

const labels = { MATCHED: "통근 조건 충족", NEEDS_REVIEW: "확인 필요", NOT_MATCHED: "조건 미충족" };
const modes = { CAR: "자차", BUS_ONLY: "버스", SUBWAY_ONLY: "지하철", TRANSIT: "대중교통" };

export default function CoordinatorCommutePanel({ result, selected, onSelect, onContinue, onFindListings, onEdit }) {
  if (result.status === "idle") return null;
  const loading = result.status === "loading";
  const ready = result.status === "ready";
  const selectedRow = result.rows.find(row => row.name === selected && row.status !== "NOT_MATCHED");
  const changed = result.reply?.data?.proposed_conditions;
  return <section className="maru-results" aria-label="총괄 AI 1차 지역 후보" aria-busy={loading}
    style={{ maxHeight: "none", overflow: "visible" }}>
    <h2>1차 지역 후보</h2>
    {loading ? <Skeleton variant="choice" showLabel label="선택한 근무지와 통근 조건을 확인하고 있어요." />
      : <p role={["error", "stale"].includes(result.status) ? "alert" : "status"}>
        {result.error || result.reply?.message || "통근 조건에 맞는 동네를 확인해 주세요."}
      </p>}
    {result.status === "needs_confirmation" && <>
      {changed && <p>{[
        changed.transport_mode && "교통수단: " + (modes[changed.transport_mode] ?? changed.transport_mode),
        changed.max_commute_minutes != null && "편도 통근: " + changed.max_commute_minutes + "분",
      ].filter(Boolean).join(" · ")}</p>}
      <div className="maru-actions">
        <button type="button" className="maru-primary" onClick={() => result.send("변경 확인", "confirm")}>변경 확인</button>
        <button type="button" onClick={() => result.send("변경 취소", "cancel")}>변경 취소</button>
      </div>
    </>}
    {["error", "stale"].includes(result.status) &&
      <button type="button" onClick={result.retry}>다시 확인</button>}
    {ready && !result.rows.length && <>
      <p>현재 통근 조건에 맞는 지역 후보가 없어요.</p>
      <button type="button" onClick={onEdit}>통근 조건 수정</button>
    </>}
    {ready && result.rows.length > 0 && <>
      <ul className="maru-candidates" style={{ gridTemplateColumns: "minmax(0, 1fr)" }}>
        {result.rows.map(row => <li key={row.regionCode}>
          <button type="button" aria-pressed={selected === row.name} disabled={row.status === "NOT_MATCHED"}
            onClick={() => onSelect(row.name)}>
            <strong>{row.name}</strong>
            <span>{row.commute == null ? "통근시간 확인 필요" : "편도 " + row.commute + "분"} · {labels[row.status]}</span>
            {row.source === "DEMO" && <small>시연 데이터</small>}
          </button>
        </li>)}
      </ul>
      <div className="maru-actions">
        <button type="button" className="maru-primary" onClick={onContinue}
          disabled={!result.rows.some(row => row.status !== "NOT_MATCHED")}>주택·선호도 조건으로 계속</button>
        {onFindListings && <button type="button" onClick={() => onFindListings(selectedRow)} disabled={!selectedRow}>
          선택한 동네 매물 보기
        </button>}
        <button type="button" onClick={onEdit}>통근 조건 수정</button>
      </div>
    </>}
  </section>;
}
