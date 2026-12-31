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

function socialErrorMessage(error, label) {
  switch (error.status) {
    case 401: return `${label} 인증이 만료되었거나 사용할 수 없는 계정이에요. 다시 시도해 주세요.`;
    case 409: return "이미 가입된 이메일이에요. 기존 로그인 정보로 연결할 수 있어요.";
    case 422: return label === "카카오"
      ? "가입하려면 인증된 이메일이 필요해요. 카카오계정의 이메일을 확인하고, 다시 로그인해 이메일 제공에 동의해 주세요."
      : `가입하려면 이메일이 필요해요. ${label} 로그인을 다시 눌러 이메일 제공에 동의해 주세요.`;
    case 428: return `처음 ${label} 계정으로 가입하려면 필수 약관에 동의한 뒤 다시 로그인해 주세요.`;
    case 503: return `지금은 ${label} 로그인을 사용할 수 없어요. 잠시 후 다시 시도해 주세요.`;
    default: return error.message || `${label} 로그인에 실패했어요.`;
  }
}

async function loginWithSocial(provider, label, body) {
  try {
    const session = await apiRequest(`/api/users/login/${provider}`, {
      method: "POST", headers: { "X-Requested-With": "XmlHttpRequest" }, body: JSON.stringify(body),
    });
    saveServerSession(session);
    return { ok: true, user: publicUser(session) };
  } catch (error) {
    return { ok: false, status: error.status, linkTicket: error.linkTicket, message: socialErrorMessage(error, label) };
  }
}

export function loginWithGoogleCode(code, termsAccepted = false) {
  return loginWithSocial("google", "Google", { code, termsAccepted });
}

export function loginWithNaverCode({ code, state, termsAccepted = false }) {
  return loginWithSocial("naver", "네이버", { code, state, termsAccepted });
}

export function loginWithKakaoCode({ code, termsAccepted = false }) {
  return loginWithSocial("kakao", "카카오", { code, termsAccepted });
}

export async function linkSocialAccount({ linkTicket, userId, password }) {
  try {
    const session = await apiRequest("/api/users/login/social/link", {
      method: "POST", headers: { "X-Requested-With": "XmlHttpRequest" }, body: JSON.stringify({ linkTicket, userId, password }),
    });
    saveServerSession(session);
    return { ok: true, user: publicUser(session) };
  } catch {
    return { ok: false, message: "계정을 연결하지 못했어요. 소셜 로그인부터 다시 시도해 주세요." };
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
