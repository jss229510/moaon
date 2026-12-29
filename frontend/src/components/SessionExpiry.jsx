import React, { useEffect, useState } from "react";
import { getServerSession } from "../utils/apiClient";
import { extendSession } from "../utils/authStore";
import { getTokenExpiryMs, remainingSeconds, formatRemainingTime } from "../utils/sessionExpiry";

function readRemaining() {
  return remainingSeconds(getTokenExpiryMs(getServerSession()?.token));
}

export default function SessionExpiry({ children, onNotify }) {
  const [seconds, setSeconds] = useState(readRemaining);
  const [pending, setPending] = useState(false);

  async function handleExtend() {
    setPending(true);
    try {
      if (await extendSession()) {
        setSeconds(readRemaining());
        onNotify("로그인 시간이 지금부터 2시간으로 연장됐어요.");
      }
    } catch (error) {
      if (error.status !== 401) onNotify("로그인 시간을 연장하지 못했어요. 다시 시도해 주세요.");
    } finally {
      setPending(false);
    }
  }

  useEffect(() => {
    const update = () => setSeconds(readRemaining());
    update();
    const interval = window.setInterval(update, 1000);
    window.addEventListener("focus", update);
    document.addEventListener("visibilitychange", update);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener("focus", update);
      document.removeEventListener("visibilitychange", update);
    };
  }, []);

  if (seconds === null) return children;
  return (
    <>
      <span className="header-session-name">
        {children}
        <button
          type="button"
          className="header-session-extend"
          disabled={pending || seconds === 0}
          title={seconds === 0 ? "로그인이 만료됐어요" : "로그인 시간을 2시간으로 연장"}
          onClick={handleExtend}
        >
          {pending ? "…" : "연장"}
        </button>
      </span>
      <span className={`header-session-expiry${seconds <= 300 ? " is-expiring" : ""}`} title="로그인 만료까지 남은 시간">
        <span className="header-session-label">만료까지</span>
        <time>{formatRemainingTime(seconds)}</time>
      </span>
    </>
  );
}
