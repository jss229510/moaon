// 관리자 로그인 화면을 표시합니다.
import React, { useState } from "react";

export default function AdminLoginPage({ onLogin }) {
  const [loginId, setLoginId] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  async function submit(event) {
    event.preventDefault();
    setError("");
    setLoading(true);
    try {
      const response = await fetch("/api/admin/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ loginId: loginId.trim(), password }),
      });
      if (!response.ok) throw new Error("아이디 또는 비밀번호를 확인해 주세요.");
      const session = await response.json();
      if (!session.token) throw new Error("관리자 인증 응답이 올바르지 않습니다.");
      setPassword("");
      onLogin(session);
    } catch (loginError) {
      setError(loginError instanceof TypeError ? "서버에 연결할 수 없습니다. 백엔드 실행 상태를 확인해 주세요."
        : loginError.message || "로그인에 실패했습니다.");
    } finally {
      setLoading(false);
    }
  }

  return <main className="admin-login-page">
    <div className="admin-login-shell">
      <section className="admin-login-intro"><small>운영 전용 · MOA:ON</small><h1>MOA:ON</h1>
        <h2>운영을 위한<br />차분한 시작.</h2><p>청년의 주거 경험을 지키는<br />관리자 전용 공간</p>
        <ul><li>최초 생성된 관리자 1개 계정</li><li>회원 로그인과 분리된 인증</li><li>실제 작업은 서버에서 권한 확인</li></ul>
      </section>
      <section className="admin-login-form-panel"><form onSubmit={submit}>
        <small>ADMIN CONSOLE</small><h2>관리자 로그인</h2><p>등록된 관리자 아이디로 접속합니다.</p>
        <label>아이디<input type="text" autoComplete="username" autoCapitalize="none" spellCheck={false} maxLength={255} value={loginId} onChange={(event) => setLoginId(event.target.value)} required /></label>
        <label>비밀번호<input type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} required /></label>
        {error && <p className="admin-login-error" role="alert">{error}</p>}
        <button type="submit" disabled={loading}>{loading ? "확인 중..." : "로그인"}</button>
        <p className="admin-login-hint">관리자 신규 가입은 제공하지 않습니다.</p>
      </form></section>
    </div>
  </main>;
}
