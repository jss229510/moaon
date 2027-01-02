import React, { useEffect, useRef, useState } from "react";
import { apiRequest } from "../../utils/apiClient.js";

export default function JourneyOfferSearch({ onPick, batch, onSearchRegion }) {
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const active = useRef(null);
  useEffect(() => () => active.current?.abort(), []);
  async function search() {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setBusy(true); setNotice("");
    try {
      const result = await apiRequest("/api/my/maru/first-stage-preparation", { signal: controller.signal });
      if (!controller.signal.aborted) {
        const region = result.candidates?.[0];
        if (result.status === "ready" && region?.sido) onSearchRegion([region.sido, region.sigungu].filter(Boolean).join(" "));
        else setNotice("기본정보에서 근무 지역을 먼저 입력해 주세요.");
      }
    } catch (error) {
      if (!controller.signal.aborted) setNotice(error.message);
    } finally {
      if (!controller.signal.aborted) setBusy(false);
      active.current = null;
    }
  }
  return <section className="journey-found-region">
    <button type="button" className="journey-primary" disabled={busy} onClick={search}>{busy ? "검색 중…" : "근무 지역 기준 매물 찾기"}</button>
    {notice && <p role="status">{notice}</p>}
    {batch?.homes.map(home => <article key={home.id}><strong>{home.title}</strong>
      <p>{home.region} · 보증금 {home.deposit_won?.toLocaleString() ?? "미확인"}원 / 월세 {home.monthly_rent_won?.toLocaleString() ?? "미확인"}원</p>
      {home.source_kind === "RENTAL_TRANSACTION" && <small>과거 실거래 사례 · 현재 입주 가능 여부 미확인</small>}
      <button type="button" onClick={() => onPick(home, batch)}>이 매물 선택해 두기</button>
    </article>)}
  </section>;
}
