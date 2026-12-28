import React, { useEffect, useState } from "react";
import { getServerSession } from "../utils/apiClient";
import { getTokenExpiryMs, remainingSeconds, formatRemainingTime } from "../utils/sessionExpiry";

function readRemaining() {
  return remainingSeconds(getTokenExpiryMs(getServerSession()?.token));
}

export default function SessionExpiry() {
  const [seconds, setSeconds] = useState(readRemaining);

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

  if (seconds === null) return null;
  return (
    <span className={`header-session-expiry${seconds <= 300 ? " is-expiring" : ""}`} title="로그인 만료까지 남은 시간">
      <span className="header-session-label">만료까지</span>
      <time>{formatRemainingTime(seconds)}</time>
    </span>
  );
}
