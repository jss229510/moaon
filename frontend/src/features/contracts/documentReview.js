export const filesPath = "/api/my/contract-files";
export const fields = {
  leaseType: "계약 유형", depositWon: "보증금", monthlyRentWon: "월세",
  maintenanceFeeWon: "관리비", startDate: "계약 시작일", endDate: "계약 종료일",
  transferWon: "이체 금액", specialClauses: "특약사항",
};
export const states = {
  PENDING: "검토 대기", PROCESSING: "분석 중", NEEDS_REVIEW: "확인 필요",
  REVISION_REQUESTED: "수정 요청 중", REVISED: "수정본 등록", COMPLETED: "검토 완료", FAILED: "분석 실패",
};
export function showValue(key, value) {
  if (value == null || value === "") return "미확인";
  if (key.endsWith("Won")) return Number(value).toLocaleString("ko-KR") + "원";
  if (key === "leaseType") return value === "JEONSE" ? "전세" : "월세";
  return String(value);
}

export function compareFields(previous, current) {
  return Object.keys(fields).filter(key => (previous?.[key] ?? null) !== (current?.[key] ?? null));
}

export function draftRoute(itemId, id) {
  const params = new URLSearchParams();
  if (itemId != null) params.set("itemId", itemId);
  if (id) params.set("id", id);
  return filesPath + "/drafts" + (params.size ? "?" + params : "");
}
