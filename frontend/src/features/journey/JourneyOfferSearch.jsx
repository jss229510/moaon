import React, { useEffect, useRef, useState } from "react";
import { searchJourneyOffers } from "./journeyOfferClient.js";
import { canReviewHousingPolicy } from "./listingToHome.js";

export default function JourneyOfferSearch({ onPick }) {
  const [batch, setBatch] = useState(null);
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const active = useRef(null);
  const conversation = useRef(null);
  useEffect(() => () => active.current?.abort(), []);
  async function search() {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setBusy(true); setNotice(""); setBatch(null);
    try {
      const result = await searchJourneyOffers(conversation, controller.signal);
      if (!controller.signal.aborted) {
        setBatch(result);
        if (!result.homes.length) setNotice("이 조건에서 찾은 매물이 없어요.");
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
      <button type="button" disabled={!canReviewHousingPolicy(home.source_kind)} onClick={() => onPick(home, batch)}>이 매물로 정책 분석</button>
    </article>)}
  </section>;
}
