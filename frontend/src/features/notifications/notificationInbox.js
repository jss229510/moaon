// 상단 알림의 서버 응답 정리와 이동할 화면을 정합니다.
export const NOTIFICATIONS_CHANGED_EVENT = "housing:notifications-changed";

// 이 상태가 저장되면 알림 내용도 달라질 수 있어 목록을 다시 불러옵니다.
const notificationSources = new Set(["journey", "savedPolicies", "notifications", "documents"]);
export const affectsNotifications = (stateKey) => notificationSources.has(stateKey);

const types = new Set(["schedule", "policy", "document"]);

export function readNotifications(value) {
  if (!Array.isArray(value?.items)) throw new Error("Invalid notification list");
  return value.items.filter((item) => typeof item?.id === "string" && item.id && types.has(item.type) && typeof item.title === "string")
    .map(({ id, type, title, message, policyId, read }) => ({ id, type, title, message: message ?? "", policyId: policyId ?? null, read: read === true }));
}

export const countUnread = (items) => items.filter((item) => !item.read).length;

export function markItemsRead(items, ids) {
  const targets = new Set(ids);
  return items.map((item) => (targets.has(item.id) && !item.read ? { ...item, read: true } : item));
}

// App의 navigate(step, changes)에 그대로 넘깁니다.
export function notificationTarget(item) {
  if (item.type === "policy" && item.policyId) return ["support", { policyId: item.policyId }];
  if (item.type === "document") return ["documents", {}];
  return ["mypage", { section: "maru" }];
}
