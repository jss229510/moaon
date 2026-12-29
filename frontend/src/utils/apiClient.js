// API 클라이언트 관련 공통 기능을 제공합니다.
const SESSION_KEY = "housingServerSession";

export function getServerSession() {
  try {
    const session = JSON.parse(window.sessionStorage.getItem(SESSION_KEY));
    return session?.token ? session : null;
  } catch {
    window.sessionStorage.removeItem(SESSION_KEY);
    return null;
  }
}

export function saveServerSession(session) {
  window.sessionStorage.setItem(SESSION_KEY, JSON.stringify(session));
  window.localStorage.removeItem(SESSION_KEY);
}

export function clearServerSession() {
  window.sessionStorage.removeItem(SESSION_KEY);
  window.localStorage.removeItem(SESSION_KEY);
}

export async function apiRequest(path, options = {}) {
  const session = getServerSession();
  const headers = new Headers(options.headers);
  if (session?.token) headers.set("Authorization", `Bearer ${session.token}`);
  if (options.body && !(options.body instanceof FormData) && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");

  const response = await fetch(path, { ...options, headers });
  if (!response.ok) {
    if (response.status === 401 && session?.token && getServerSession()?.token === session.token) {
      clearServerSession();
      window.dispatchEvent(new Event("housing:session-expired"));
    }
    const errorText = await response.text();
    let payload = null;
    try {
      payload = JSON.parse(errorText);
    } catch { /* Preserve existing text-only error responses. */ }
    const error = new Error(payload?.detail || payload?.message || (payload ? "요청 처리에 실패했어요." : errorText) || "요청 처리에 실패했어요.");
    error.status = response.status;
    error.code = payload?.error_code ?? null;
    error.linkTicket = typeof payload?.linkTicket === "string" ? payload.linkTicket : null;
    throw error;
  }
  if (response.status === 204) return null;
  if (options.responseType === "blob") return response.blob();
  return response.json();
}
