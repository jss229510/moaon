// 인증 저장 관련 공통 기능을 제공합니다.
import {
  apiRequest,
  clearServerSession,
  getServerSession,
  saveServerSession,
} from "./apiClient.js";

function publicUser(session) {
  return {
    email: session.email,
    userId: session.userId,
    nickname: session.nickname,
  };
}

export function getCurrentUser() {
  const session = getServerSession();
  return session ? publicUser(session) : null;
}

export async function registerAccount({ email, userId, nickname, password }) {
  try {
    await apiRequest("/api/users", {
      method: "POST",
      body: JSON.stringify({ email, userId, nickname, password }),
    });
    return { ok: true };
  } catch (error) {
    return { ok: false, message: error.message || "회원가입에 실패했어요." };
  }
}

export async function loginAccount({ userId, password }) {
  try {
    const session = await apiRequest("/api/users/login", {
      method: "POST",
      body: JSON.stringify({ userId, password }),
    });
    saveServerSession(session);
    return { ok: true, user: publicUser(session) };
  } catch (error) {
    return { ok: false, message: error.message || "로그인에 실패했어요." };
  }
}

export async function loginWithGoogleCode(code, termsAccepted = false) {
  try {
    const session = await apiRequest("/api/users/login/google", {
      method: "POST", headers: { "X-Requested-With": "XmlHttpRequest" }, body: JSON.stringify({ code, termsAccepted }),
    });
    saveServerSession(session);
    return { ok: true, user: publicUser(session) };
  } catch (error) {
    return { ok: false, status: error.status, linkTicket: error.linkTicket, message: error.status === 428 ? "처음 Google 계정으로 가입하려면 필수 약관에 동의해 주세요." : error.status === 409 ? "기존 계정과 충돌합니다. 기존 로그인 정보로 연결할 수 있어요." : error.message || "Google 로그인에 실패했어요." };
  }
}

export async function linkGoogleAccount({ linkTicket, userId, password }) {
  try {
    const session = await apiRequest("/api/users/login/google/link", {
      method: "POST", headers: { "X-Requested-With": "XmlHttpRequest" }, body: JSON.stringify({ linkTicket, userId, password }),
    });
    saveServerSession(session);
    return { ok: true, user: publicUser(session) };
  } catch (error) {
    return { ok: false, message: "계정을 연결하지 못했어요. Google 로그인부터 다시 시도해 주세요." };
  }
}

export async function changePassword({ currentPassword, newPassword }) {
  try {
    await apiRequest("/api/users/me/password", {
      method: "POST",
      body: JSON.stringify({ currentPassword, newPassword }),
    });
    return { ok: true };
  } catch (error) {
    return { ok: false, message: error.message || "비밀번호를 변경하지 못했어요." };
  }
}

export async function clearMyData(confirmEmail) {
  try {
    await apiRequest("/api/users/me/data", {
      method: "DELETE",
      body: JSON.stringify({ confirmEmail }),
    });
    return { ok: true };
  } catch (error) {
    return { ok: false, message: error.message || "데이터를 삭제하지 못했어요." };
  }
}

export async function extendSession() {
  const current = getServerSession();
  if (!current) return false;
  const renewed = await apiRequest("/api/users/me/session/extend", { method: "POST" });
  if (getServerSession()?.token !== current.token) return false;
  if (!renewed?.token || renewed.userId !== current.userId) throw new Error("Invalid session");
  saveServerSession(renewed);
  return true;
}

export function logoutAccount() {
  const session = getServerSession();
  clearServerSession();
  if (session?.token) {
    fetch("/api/users/logout", {
      method: "POST",
      headers: { Authorization: `Bearer ${session.token}` },
    }).catch(() => undefined);
  }
}
