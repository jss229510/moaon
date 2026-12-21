// 필터 막대 컴포넌트를 표시합니다.
import React, { useEffect, useState } from "react";

export const roomTypes = ["원룸", "1.5룸", "투룸"];
export const dealTypes = ["월세", "전세"];

function readFilters() {
  const params = new URLSearchParams(window.location.search);
  return {
    room: roomTypes.includes(params.get("room")) ? params.get("room") : "원룸",
    deal: dealTypes.includes(params.get("deal")) ? params.get("deal") : "월세",
  };
}

function FilterBar({ value, onChange }) {
  const [filters, setFilters] = useState(() => value ?? readFilters());

  useEffect(() => {
    if (value) setFilters(value);
  }, [value]);

  // 이미 선택된 값을 다시 누르면 선택을 풀어(null) 전체 유형을 보여 줍니다.
  const update = (key, nextValue) => {
    const next = { ...filters, [key]: filters[key] === nextValue ? null : nextValue };
    setFilters(next);
    const params = new URLSearchParams(window.location.search);
    for (const name of ["room", "deal"]) {
      if (next[name]) params.set(name, next[name]);
      else params.delete(name);
    }
    const query = params.toString();
    window.history.replaceState(null, "", `${window.location.pathname}${query ? `?${query}` : ""}`);
    onChange?.(next);
  };

  const option = (key, item) => <button type="button" className={filters[key] === item ? "active" : ""} aria-pressed={filters[key] === item} key={item} onClick={() => update(key, item)} title={filters[key] === item ? "한 번 더 누르면 선택이 풀려요" : undefined}>{item}</button>;

  return <section className="dashboard-filter-bar" aria-label="지역 기록 필터">
    <div className="dashboard-filter-group"><span>방 유형</span><div role="group" aria-label="방 유형">{roomTypes.map((room) => option("room", room))}</div></div>
    <div className="dashboard-filter-group"><span>거래 유형</span><div role="group" aria-label="거래 유형">{dealTypes.map((deal) => option("deal", deal))}</div></div>
  </section>;
}

export default FilterBar;
