// 계정 화면을 표시합니다.
import React, { useState } from "react";

export default function AccountPage({ loginId, onLogout }) {
  const [showConfirmation, setShowConfirmation] = useState(false);
  return <div>
    <div className="admin-account-grid">
      <section className="admin-card admin-account-card"><h2>등록 계정</h2><span className="admin-status">관리자</span>
        <dl><dt>로그인 아이디</dt><dd>{loginId}</dd></dl>
        <button type="button" onClick={() => setShowConfirmation(true)}>관리자 화면 나가기</button>
      </section>
      <section className="admin-card admin-account-card"><h2>비밀번호 변경</h2>
        <p>백엔드 연결 전입니다. 실제 비밀번호를 입력하지 마세요.</p>
        <label>현재 비밀번호<input type="password" disabled placeholder="백엔드 연결 후 사용" /></label>
        <label>새 비밀번호<input type="password" disabled placeholder="백엔드 연결 후 사용" /></label>
        <label>새 비밀번호 확인<input type="password" disabled placeholder="백엔드 연결 후 사용" /></label>
        <button type="button" disabled>비밀번호 변경</button>
      </section>
    </div>
    {showConfirmation && <div className="admin-dialog-backdrop"><div className="admin-card admin-dialog" role="dialog" aria-modal="true" aria-labelledby="logout-dialog-title">
      <h2 id="logout-dialog-title">관리자 화면 나가기</h2><p>로그아웃하고 관리자 로그인 화면으로 이동합니다.</p>
      <div className="admin-listing-actions"><button type="button" onClick={() => setShowConfirmation(false)}>취소</button><button type="button" onClick={onLogout}>나가기</button></div>
    </div></div>}
  </div>;
}
