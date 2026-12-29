// 마이페이지 "계정 정보" 화면과 약관 안내 창입니다.
import React, { useEffect, useState } from "react";
import { links } from "../../links";
import { saveUserState } from "../../utils/userStateSync";
import { changePassword, clearMyData } from "../../utils/authStore";
import { clearUserLocalData } from "../../utils/userLocalData";

const accountGuides = {
  "/privacy": {
    title: "개인정보 처리방침",
    body: "닉네임, 이사 조건, 관심 지역처럼 서비스 제공에 필요한 정보만 목적에 맞게 사용합니다. 계정 정보 탭에서 저장한 정보는 언제든 수정할 수 있어요.",
  },
  "/ai-guide": {
    title: "AI 사용 안내",
    body: "추천과 안내는 입력한 조건 및 공개 데이터를 바탕으로 한 참고 정보입니다. 계약, 정책 신청, 법률 판단은 공인중개사·기관·전문가의 최종 확인이 필요합니다.",
  },
  "/data-sources": {
    title: "데이터 출처·공공누리 표기",
    body: "지역 시세와 정책 안내에는 공공데이터 및 서비스 내 데모 데이터를 함께 사용합니다. 실제 신청과 계약 전에는 각 기관의 최신 공고와 원본 정보를 확인해 주세요.",
  },
};

export function AccountGuideModal() {
  const [guide, setGuide] = useState(null);

  useEffect(() => {
    const openGuide = (event) => {
      const link =
        event.target instanceof Element
          ? event.target.closest(".account-links a")
          : null;
      const nextGuide = link && accountGuides[link.getAttribute("href")];
      if (!nextGuide) return;
      event.preventDefault();
      setGuide(nextGuide);
    };
    document.addEventListener("click", openGuide);
    return () => document.removeEventListener("click", openGuide);
  }, []);

  if (!guide) return null;
  return (
    <div className="account-modal-backdrop" role="presentation">
      <section
        className="account-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="account-guide-title"
      >
        <h3 id="account-guide-title">{guide.title}</h3>
        <p>{guide.body}</p>
        <div className="account-modal-actions">
          <button type="button" onClick={() => setGuide(null)}>
            확인
          </button>
        </div>
      </section>
    </div>
  );
}

export default function AccountSettings({ profile, setProfile, onNotify }) {
  const [tab, setTab] = useState("basic");
  const [passwords, setPasswords] = useState({
    current: "",
    next: "",
    confirm: "",
  });
  const [deleteEmail, setDeleteEmail] = useState("");
  const [deleteOpen, setDeleteOpen] = useState(false);
  const passwordError =
    passwords.next && passwords.next !== passwords.confirm
      ? "새 비밀번호가 일치하지 않아요."
      : "";
  const saveProfile = () => {
    window.sessionStorage.setItem(
      "housingUserProfile",
      JSON.stringify(profile),
    );
    saveUserState("profile", profile).catch(() => undefined);
    onNotify("기본 정보를 저장했습니다.");
  };
  const savePassword = async () => {
    if (!passwords.current || passwords.next.length < 8 || passwordError)
      return;
    const result = await changePassword({ currentPassword: passwords.current, newPassword: passwords.next });
    if (!result.ok) {
      onNotify(result.message);
      return;
    }
    setPasswords({ current: "", next: "", confirm: "" });
    onNotify("비밀번호를 변경했습니다.");
  };
  const deleteMyData = async () => {
    const result = await clearMyData(deleteEmail);
    if (!result.ok) {
      onNotify(result.message);
      return;
    }
    setDeleteOpen(false);
    setDeleteEmail("");
    // 화면 곳곳의 캐시까지 비우고 서버의 빈 상태로 다시 불러옵니다.
    clearUserLocalData();
    window.sessionStorage.setItem("housingUserProfile", JSON.stringify({ ...profile }));
    window.location.reload();
  };
  return (
    <section className="account-settings">
      <nav className="account-tabs" aria-label="계정 정보 탭">
        {[
          ["basic", "기본 정보"],
          ["security", "보안"],
          ["privacy", "동의·개인정보"],
        ].map(([key, label]) => (
          <button
            type="button"
            className={tab === key ? "active" : ""}
            key={key}
            onClick={() => setTab(key)}
          >
            {label}
          </button>
        ))}
      </nav>
      {tab === "basic" && (
        <section className="account-settings-card">
          <h2>기본 정보</h2>
          <p>서비스에서 사용할 기본 정보를 관리합니다.</p>
          <div className="account-form">
            <label className="account-field">
              닉네임
              <input
                value={profile.name}
                onChange={(event) =>
                  setProfile((value) => ({
                    ...value,
                    name: event.target.value,
                  }))
                }
              />
            </label>
            <label className="account-field">
              이메일 <small>로그인 계정은 변경할 수 없어요.</small>
              <input value={profile.email} readOnly />
            </label>
            <label className="account-field">
              월 소득 (만원)
              <input
                type="number"
                min="0"
                value={profile.income}
                onChange={(event) =>
                  setProfile((value) => ({
                    ...value,
                    income: event.target.value,
                  }))
                }
              />
            </label>
            <button
              className="account-save"
              type="button"
              onClick={saveProfile}
            >
              저장
            </button>
          </div>
        </section>
      )}
      {tab === "security" && (
        <section className="account-settings-card">
          <h2>보안</h2>
          <p>비밀번호는 8자 이상으로 입력해 주세요.</p>
          <div className="account-form">
            <label className="account-field">
              현재 비밀번호
              <input
                type="password"
                value={passwords.current}
                onChange={(event) =>
                  setPasswords((value) => ({
                    ...value,
                    current: event.target.value,
                  }))
                }
              />
            </label>
            <label className="account-field">
              새 비밀번호
              <input
                type="password"
                value={passwords.next}
                onChange={(event) =>
                  setPasswords((value) => ({
                    ...value,
                    next: event.target.value,
                  }))
                }
              />
            </label>
            <label className="account-field">
              새 비밀번호 확인
              <input
                type="password"
                value={passwords.confirm}
                onChange={(event) =>
                  setPasswords((value) => ({
                    ...value,
                    confirm: event.target.value,
                  }))
                }
              />
              {passwordError && (
                <span className="account-password-error">{passwordError}</span>
              )}
            </label>
            <button
              className="account-save"
              type="button"
              disabled={
                !passwords.current ||
                passwords.next.length < 8 ||
                Boolean(passwordError)
              }
              onClick={savePassword}
            >
              비밀번호 변경
            </button>
          </div>
          <h3 style={{ margin: "27px 0 12px", fontSize: 15 }}>
            최근 로그인 기록
          </h3>
          <div className="login-history">
            <div>
              <b>Chrome · Windows</b>
              <small>오늘 14:20 · 현재 세션</small>
            </div>
            <div>
              <b>Safari · iPhone</b>
              <small>어제 09:12</small>
            </div>
            <div>
              <b>Chrome · Windows</b>
              <small>2026.11.18 19:40</small>
            </div>
          </div>
        </section>
      )}
      {tab === "privacy" && (
        <>
          <section className="account-settings-card">
            <h2>동의·개인정보</h2>
            <p>선택 동의는 언제든 변경할 수 있습니다.</p>
            <div className="consent-list">
              <div className="consent-row">
                <div>
                  <b>서비스 이용 필수 동의</b>
                  <small>서비스 제공을 위해 필요한 동의</small>
                </div>
                <input
                  className="consent-switch"
                  type="checkbox"
                  checked
                  readOnly
                />
              </div>
              <div className="consent-row">
                <div>
                  <b>맞춤 정책·매물 알림</b>
                  <small>동의일시 2026.11.23 14:20</small>
                </div>
                <input
                  className="consent-switch"
                  type="checkbox"
                  defaultChecked
                />
              </div>
              <div className="consent-row">
                <div>
                  <b>서비스 개선을 위한 선택 동의</b>
                  <small>동의일시 미동의</small>
                </div>
                <input className="consent-switch" type="checkbox" />
              </div>
            </div>
            <h3 style={{ margin: "22px 0 10px", fontSize: 15 }}>
              데이터 보관 안내
            </h3>
            <table className="retention-table">
              <tbody>
                <tr>
                  <th>미사용 문서</th>
                  <td>업로드 후 90일</td>
                </tr>
                <tr>
                  <th>AI 설명 기록</th>
                  <td>생성 후 180일</td>
                </tr>
                <tr>
                  <th>탈퇴 계정 데이터</th>
                  <td>탈퇴 후 30일 내 완전 삭제</td>
                </tr>
              </tbody>
            </table>
            <div className="account-links">
              <a href="/privacy" target="_blank" rel="noreferrer">
                개인정보 처리방침
              </a>
              <a href="/ai-guide" target="_blank" rel="noreferrer">
                AI 사용 안내
              </a>
              <a href="/data-sources" target="_blank" rel="noreferrer">
                데이터 출처·공공누리 표기
              </a>
            </div>
          </section>
          <section className="account-settings-card account-danger">
            <h2>위험 영역</h2>
            <p>
              내 데이터 전체 삭제는 되돌릴 수 없어요. 계정은 남고 저장된
              데이터와 업로드한 계약서 파일이 삭제됩니다.
            </p>
            <button
              className="account-delete"
              type="button"
              onClick={() => setDeleteOpen(true)}
            >
              내 데이터 전체 삭제
            </button>
          </section>
        </>
      )}
      {deleteOpen && (
        <div className="account-modal-backdrop">
          <section className="account-modal" role="dialog" aria-modal="true">
            <h3>내 데이터를 삭제할까요?</h3>
            <p>
              저장된 조건, 관심 목록, 체크리스트, 비교 기록이 삭제됩니다. 되돌릴
              수 없어요.
            </p>
            <input
              value={deleteEmail}
              onChange={(event) => setDeleteEmail(event.target.value)}
              placeholder={profile.email}
              aria-label="이메일 확인"
            />
            <div className="account-modal-actions">
              <button
                type="button"
                onClick={() => {
                  setDeleteOpen(false);
                  setDeleteEmail("");
                }}
              >
                취소
              </button>
              <button
                className="danger"
                type="button"
                disabled={deleteEmail !== profile.email}
                onClick={deleteMyData}
              >
                삭제
              </button>
            </div>
          </section>
        </div>
      )}
    </section>
  );
}
