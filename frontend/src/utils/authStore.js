// 인증 저장 관련 공통 기능을 제공합니다.
import {
  apiRequest,
  clearServerSession,
  getServerSession,
  saveServerSession,
} from "./apiClient";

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

// TODO(임시): 실제 Google OAuth를 붙이기 전까지 쓰는 데모 계정 자동 로그인입니다. 배포 전에 지워 주세요.
const GOOGLE_DEMO_ACCOUNT = {
  email: "google.demo@example.com",
  userId: "google_demo",
  nickname: "구글 사용자",
  password: "google-demo-2026",
};

// 계정은 DB에 미리 만들어 둡니다. 없을 때 자동 가입을 하면 SMTP가 설정된 서버에서는 실제 인증 메일이 나가므로 하지 않습니다.
export async function loginWithGoogleDemo() {
  const { userId, password } = GOOGLE_DEMO_ACCOUNT;
  const result = await loginAccount({ userId, password });
  if (result.ok) return result;
  return { ok: false, message: `임시 Google 로그인(데모 계정 ${userId})에 실패했어요. ${result.message}` };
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
