// JWT의 만료 클레임은 화면 표시용으로만 읽습니다. 인증 검증은 서버가 담당합니다.
export function getTokenExpiryMs(token) {
  if (typeof token !== "string") return null;
  try {
    const parts = token.split(".");
    if (parts.length !== 3 || !parts[1]) return null;
    const payload = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const claims = JSON.parse(atob(payload.padEnd(Math.ceil(payload.length / 4) * 4, "=")));
    return typeof claims.exp === "number" && Number.isFinite(claims.exp) && claims.exp > 0
      ? claims.exp * 1000 : null;
  } catch {
    return null;
  }
}

export function remainingSeconds(expiresAt, now = Date.now()) {
  return expiresAt === null ? null : Math.max(0, Math.ceil((expiresAt - now) / 1000));
}

export function formatRemainingTime(seconds) {
  if (seconds === null) return "--:--:--";
  return [Math.floor(seconds / 3600), Math.floor(seconds % 3600 / 60), seconds % 60]
    .map(value => String(value).padStart(2, "0")).join(":");
}
