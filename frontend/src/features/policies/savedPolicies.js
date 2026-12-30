// 관심 정책(저장한 정책) 저장소: 정책 ID 목록은 서버와 동기화하고,
// 화면에 바로 보여 줄 요약(제목·상태·기간 등)은 이 브라우저에 함께 보관합니다.
import { saveUserState } from "../../utils/userStateSync";

const IDS_KEY = "housingSavedPolicies";
const SNAPSHOTS_KEY = "housingSavedPolicySnapshots";
const SNAPSHOT_FIELDS = [
  "id", "title", "category", "region", "source", "organization", "status", "period",
  "benefit", "description", "eligibility", "applicationMethod", "documents", "originalUrl", "updatedAt", "publishedAt", "example",
];

export function readSavedPolicyIds() {
  try {
    const value = JSON.parse(localStorage.getItem(IDS_KEY) || "[]");
    return Array.isArray(value) ? value.filter((id) => typeof id === "string") : [];
  } catch { return []; }
}

export function cacheSavedPolicyIds(ids) {
  try { localStorage.setItem(IDS_KEY, JSON.stringify(ids)); } catch { /* Storage is optional. */ }
}

export function readPolicySnapshots() {
  try {
    const value = JSON.parse(localStorage.getItem(SNAPSHOTS_KEY) || "{}");
    return value && typeof value === "object" && !Array.isArray(value) ? value : {};
  } catch { return {}; }
}

export function toPolicySnapshot(policy, savedAt = Date.now()) {
  const snapshot = { savedAt };
  SNAPSHOT_FIELDS.forEach((field) => { if (policy?.[field] !== undefined && policy?.[field] !== null) snapshot[field] = policy[field]; });
  return snapshot;
}

// ids를 저장하고, 새로 저장한 정책(policy)이 있으면 요약도 남깁니다. 빠진 정책의 요약은 지웁니다.
// 브라우저 저장이 막혀 있으면 false를 돌려줍니다.
export function writeSavedPolicies(ids, policy) {
  try {
    const snapshots = readPolicySnapshots();
    if (policy?.id && ids.includes(policy.id)) snapshots[policy.id] = { ...toPolicySnapshot(policy), savedAt: snapshots[policy.id]?.savedAt ?? Date.now() };
    Object.keys(snapshots).forEach((id) => { if (!ids.includes(id)) delete snapshots[id]; });
    localStorage.setItem(IDS_KEY, JSON.stringify(ids));
    localStorage.setItem(SNAPSHOTS_KEY, JSON.stringify(snapshots));
    saveUserState("savedPolicies", ids).catch(() => undefined);
    return true;
  } catch { return false; }
}

// 되돌리기용: 지웠던 요약을 그대로 다시 넣습니다.
export function restorePolicySnapshot(snapshot) {
  if (!snapshot?.id) return;
  try {
    const snapshots = readPolicySnapshots();
    snapshots[snapshot.id] = snapshot;
    localStorage.setItem(SNAPSHOTS_KEY, JSON.stringify(snapshots));
  } catch { /* 저장이 막힌 브라우저에서는 화면에서만 되돌립니다. */ }
}

export const policySourceLabel = (source) => (source === "youth" ? "온통청년" : source === "lh" ? "LH청약플러스" : "");

// 신청 상태를 관심 정책 화면의 네 묶음으로 나눕니다.
export function policyStatusGroup(status) {
  if (status === "접수중" || status === "상시") return "open";
  if (status === "접수예정") return "upcoming";
  if (status === "마감") return "closed";
  return "check";
}
