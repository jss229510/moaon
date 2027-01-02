// 로그인한 회원의 알림을 불러오고 주기적으로 갱신합니다.
import { useCallback, useEffect, useRef, useState } from "react";
import { apiRequest, getServerSession } from "../../utils/apiClient";
import { getTokenExpiryMs, remainingSeconds } from "../../utils/sessionExpiry";
import { NOTIFICATIONS_CHANGED_EVENT, markItemsRead, readNotifications } from "./notificationInbox";

const REFRESH_MS = 5 * 60 * 1000;
const CHANGE_DELAY_MS = 600;

// 만료된 로그인으로 자동 요청을 보내면 작성 중이던 화면이 로그인 화면으로 바뀌므로 보내지 않습니다.
function canRequest() {
  const session = getServerSession();
  return Boolean(session) && remainingSeconds(getTokenExpiryMs(session.token)) !== 0;
}

export default function useNotifications(userId) {
  const [state, setState] = useState({ items: [], status: "loading" });
  // 늦게 도착한 이전 응답이 최신 목록이나 다른 계정의 목록을 덮지 않게 합니다.
  const requestId = useRef(0);

  const refresh = useCallback(() => {
    if (!userId) return;
    const showFailure = () => setState((current) => (current.status === "ready" ? current : { items: [], status: "error" }));
    if (!canRequest()) {
      showFailure();
      return;
    }
    const id = ++requestId.current;
    apiRequest("/api/my/notifications")
      .then((value) => {
        const items = readNotifications(value);
        if (id === requestId.current) setState({ items, status: "ready" });
      })
      .catch(() => {
        // 한 번 불러온 뒤의 일시적인 실패에는 기존 목록을 그대로 보여 줍니다.
        if (id === requestId.current) showFailure();
      });
  }, [userId]);

  useEffect(() => {
    setState({ items: [], status: "loading" });
    if (!userId) return undefined;
    refresh();
    let lastRefresh = Date.now();
    let changeTimer;
    const refreshIfStale = () => {
      if (document.visibilityState !== "visible" || Date.now() - lastRefresh < REFRESH_MS) return;
      lastRefresh = Date.now();
      refresh();
    };
    const refreshAfterChange = () => {
      window.clearTimeout(changeTimer);
      changeTimer = window.setTimeout(refresh, CHANGE_DELAY_MS);
    };
    const interval = window.setInterval(refreshIfStale, 60 * 1000);
    document.addEventListener("visibilitychange", refreshIfStale);
    window.addEventListener(NOTIFICATIONS_CHANGED_EVENT, refreshAfterChange);
    return () => {
      requestId.current += 1;
      window.clearInterval(interval);
      window.clearTimeout(changeTimer);
      document.removeEventListener("visibilitychange", refreshIfStale);
      window.removeEventListener(NOTIFICATIONS_CHANGED_EVENT, refreshAfterChange);
    };
  }, [userId, refresh]);

  // 화면에는 바로 반영하고, 저장에 실패하면 서버 상태로 되돌립니다.
  const markRead = useCallback((ids) => {
    if (!ids.length) return;
    const id = ++requestId.current;
    setState((current) => ({ ...current, items: markItemsRead(current.items, ids) }));
    apiRequest("/api/my/notifications/read", { method: "POST", body: JSON.stringify({ ids }) })
      .then((value) => {
        const items = readNotifications(value);
        if (id === requestId.current) setState({ items, status: "ready" });
      })
      .catch(() => { if (id === requestId.current) refresh(); });
  }, [refresh]);

  return { ...state, refresh, markRead };
}
