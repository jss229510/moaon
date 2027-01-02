export const filesPath = "/api/my/contract-files";
export const chatFilesPath = "/api/my/maru/contract-files";
export const analysisTargets = {
  registry: { title: "등기부등본", stage: 0, code: "REAL_ESTATE_REGISTER", item: "registry" },
  building: { title: "건축물대장", stage: 0, code: "BUILDING_REGISTER", item: "building" },
  lease: { title: "임대차계약서", stage: 1, code: "LEASE_CONTRACT", item: "2" },
};

export function matchesTarget(file, target) {
  const p = file.progress;
  return p?.detailedAnalysisAllowed === true
    && p.ocrStatus === "COMPLETED" && p.classificationStatus === "COMPLETED"
    && p.documentTypeCode === target.code && p.itemId === target.item
    && p.stage === (target.stage === 1 ? "CONTRACT" : "PRE_CONTRACT");
}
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

// 계약서의 기본 용도는 계약 단계다. 확정일자 참조는 별도 공유 동의를 받는다.
export function checklistChoices(code, items, policies) {
  if (!code || code === "UNKNOWN") return [];
  const allowed = new Set(policies.flatMap(policy => Object.entries(policy.targets)
    .filter(([, types]) => types.includes(code)).map(([id]) => id)));
  return items.filter(item => allowed.has(String(item.id))
    && (code !== "LEASE_CONTRACT" || String(item.id) === analysisTargets.lease.item));
}
