// r 상태 동기화 상태와 효과를 관리합니다.
import { affectsNotifications, NOTIFICATIONS_CHANGED_EVENT } from "../features/notifications/notificationInbox.js";
import { apiRequest } from "./apiClient";

export async function saveUserState(stateKey, value) {
  const saved = await apiRequest(`/api/my/state/${stateKey}`, {
    method: "PUT",
    body: JSON.stringify(value),
  });
  if (affectsNotifications(stateKey)) window.dispatchEvent(new Event(NOTIFICATIONS_CHANGED_EVENT));
  return saved;
}

export async function loadUserState(stateKey) {
  return apiRequest(`/api/my/state/${stateKey}`);
}
