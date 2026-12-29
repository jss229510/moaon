// 마이페이지 여러 화면이 함께 쓰는 시세·시각 표시 함수입니다.
import React from "react";
import { formatDeposit } from "../../utils/marketPrices";

export function ChangeText({ change }) {
  if (change === null || change === undefined) return "-";
  if (change === 0) return "– 0%";
  return `${change > 0 ? "▲" : "▼"}${Math.abs(change)}%`;
}

// 최근 중위값: 월세는 보증금·월세 두 줄, 전세는 보증금 한 줄로 보여 줍니다.
export function PriceText({ snapshot }) {
  if (!snapshot) return "시세 없음";
  if (snapshot.rent === null) return <>전세 {formatDeposit(snapshot.deposit)}원</>;
  return <>보증금 {formatDeposit(snapshot.deposit)}원<br />월세 {snapshot.rent}만원</>;
}

export const changeClass = (change, prefix) => (change > 0 ? `${prefix}-up` : change < 0 ? `${prefix}-down` : "");

export function formatViewedAt(viewedAt) {
  const minutes = Math.max(0, Math.floor((Date.now() - viewedAt) / 60000));
  if (minutes < 1) return "방금 전";
  if (minutes < 60) return `${minutes}분 전`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}시간 전`;
  return `${Math.floor(hours / 24)}일 전`;
}
