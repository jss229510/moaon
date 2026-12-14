// r 상태 동기화 상태와 효과를 관리합니다.
import { apiRequest } from "./apiClient";

export function saveUserState(stateKey, value) {
  return apiRequest(`/api/my/state/${stateKey}`, {
    method: "PUT",
    body: JSON.stringify(value),
  });
}

export async function loadUserState(stateKey) {
  return apiRequest(`/api/my/state/${stateKey}`);
}
