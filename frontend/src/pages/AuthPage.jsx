// 인증 화면을 표시합니다.
import React, { useEffect, useRef, useState } from "react";

// 개발 모드: 메일이 도착한 것처럼 잠시 뒤 인증번호를 자동으로 채운다.
const DEV_CODE_AUTOFILL_DELAY = 5000;
import { linkSocialAccount, loginAccount, loginWithKakaoCode, loginWithGoogleCode, loginWithNaverCode, registerAccount } from "../utils/authStore";
import { startKakaoLogin, startNaverLogin, takeOAuthCallback } from "../utils/oauthRedirect";

const socialLogins = [
  ["naver", "네이버", "https://cdn.simpleicons.org/naver/03C75A"],
  ["kakao", "카카오", "https://cdn.simpleicons.org/kakaotalk/3C1E1E"],
  ["github", "GitHub", "https://cdn.simpleicons.org/github/181717"],
];

// 제공자 로그인 페이지로 이동했다가 돌아오는 방식
const redirectLogins = {
  naver: { label: "네이버", clientId: import.meta.env.VITE_NAVER_CLIENT_ID, start: startNaverLogin, finish: loginWithNaverCode },
  kakao: { label: "카카오", clientId: import.meta.env.VITE_KAKAO_LOGIN_CLIENT_ID, start: startKakaoLogin, finish: loginWithKakaoCode },
};

async function readErrorMessage(response) {
  const text = await response.text();
  try {
    const error = JSON.parse(text);
    return error.detail || error.message || "요청 처리에 실패했어요.";
  } catch {
    return text || "요청 처리에 실패했어요.";
  }
}

function AuthPage({ mode, onModeChange, onComplete }) {
  const isLogin = mode === "login";
  const [error, setError] = useState("");
  const [email, setEmail] = useState("");
  const [verificationCode, setVerificationCode] = useState("");
  const [emailVerified, setEmailVerified] = useState(false);
  const [verificationMessage, setVerificationMessage] = useState("");
  const [isSendingCode, setIsSendingCode] = useState(false);
  const [isVerifyingCode, setIsVerifyingCode] = useState(false);
  const autofillTimer = useRef(null);
  const [socialLoading, setSocialLoading] = useState("");
  const [socialTermsAccepted, setSocialTermsAccepted] = useState(false);
  const [linkPending, setLinkPending] = useState(false);
  const [linkLabel, setLinkLabel] = useState("");
  const [linkUserId, setLinkUserId] = useState("");
  const [linkPassword, setLinkPassword] = useState("");
  const [linkError, setLinkError] = useState("");
  const socialTicket = useRef(null);
  const askConsentAgain = useRef("");
  const googleCodeClient = useRef(null);
  const linkDialog = useRef(null);
  const googleCallback = useRef(null);
  const finishSocialLogin = (result, label) => {
    setSocialLoading("");
    if (!result.ok) {
      socialTicket.current = result.status === 409 ? result.linkTicket : null;
      setLinkLabel(label);
      setLinkPending(Boolean(socialTicket.current));
      setLinkError("");
      return setError(socialTicket.current ? "" : result.message);
    }
    socialTicket.current = null;
    setLinkPending(false);
    onComplete(result.user, false);
  };
  googleCallback.current = async ({ code }) => {
    if (!code) { setSocialLoading(""); return setError("Google 인증 정보를 받지 못했어요."); }
    setSocialLoading("google");
    finishSocialLogin(await loginWithGoogleCode(code, socialTermsAccepted), "Google");
  };

  // 외부 로그인 화면에서 뒤로 가기로 돌아오면 이전 화면이 그대로 복원되므로 버튼을 다시 풀어준다.
  useEffect(() => {
    const restore = (event) => { if (event.persisted) setSocialLoading(""); };
    window.addEventListener("pageshow", restore);
    return () => window.removeEventListener("pageshow", restore);
  }, []);

  // 외부 로그인 화면에서 돌아온 직후 한 번만 실행한다.
  useEffect(() => {
    const callback = takeOAuthCallback();
    if (!callback) return;
    setSocialTermsAccepted(callback.termsAccepted);
    if (callback.error) { setError(callback.error); return; }
    setSocialLoading(callback.provider);
    const { label, finish } = redirectLogins[callback.provider];
    finish(callback).then((result) => {
      askConsentAgain.current = result.status === 422 ? callback.provider : "";
      finishSocialLogin(result, label);
    });
  }, []);

  const handleSocialLink = async () => {
    if (!socialTicket.current || !linkUserId.trim() || !linkPassword) {
      setLinkError("기존 사용자 ID와 비밀번호를 입력해 주세요.");
      return;
    }
    setLinkError("");
    setSocialLoading("social-link");
    const ticket = socialTicket.current;
    socialTicket.current = null;
    const result = await linkSocialAccount({ linkTicket: ticket, userId: linkUserId.trim(), password: linkPassword });
    setSocialLoading("");
    setLinkPassword("");
    if (!result.ok) {
      setLinkPending(false);
      return setError(result.message);
    }
    socialTicket.current = null;
    setLinkPending(false);
    onComplete(result.user, false);
  };

  const closeSocialLink = () => {
    if (socialLoading === "social-link") return;
    socialTicket.current = null;
    setLinkPending(false);
    setLinkUserId("");
    setLinkPassword("");
    setLinkError("");
  };

  const handleGoogleLogin = () => {
    if (!googleCodeClient.current) return setError("Google 로그인 준비 중이에요. 잠시 후 다시 시도해 주세요.");
    setError("");
    setSocialLoading("google");
    try { googleCodeClient.current.requestCode(); }
    catch { setSocialLoading(""); setError("Google 로그인 창을 열지 못했어요."); }
  };

  useEffect(() => {
    const dialog = linkDialog.current;
    if (!linkPending || !dialog) return undefined;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    dialog.showModal();
    return () => {
      document.body.style.overflow = previousOverflow;
      if (dialog.open) dialog.close();
    };
  }, [linkPending]);

  useEffect(() => {
    if (!isLogin) return undefined;
    const clientId = import.meta.env.VITE_GOOGLE_CLIENT_ID;
    if (!clientId) return undefined;
    let active = true;
    const render = () => {
      if (!active || !window.google?.accounts?.oauth2) return;
      googleCodeClient.current = window.google.accounts.oauth2.initCodeClient({
        client_id: clientId, scope: "openid email profile", ux_mode: "popup",
        callback: (response) => googleCallback.current(response),
        error_callback: () => { if (active) { setSocialLoading(""); setError("Google 로그인 창을 열지 못했어요. 다시 시도해 주세요."); } },
      });
    };
    let script = document.querySelector('script[src="https://accounts.google.com/gsi/client"]');
    if (!script) {
      script = document.createElement("script");
      script.src = "https://accounts.google.com/gsi/client";
      script.async = true;
      document.head.appendChild(script);
    }
    const fail = () => { if (active) setError("Google 로그인 화면을 불러오지 못했어요."); };
    script.addEventListener("load", render);
    script.addEventListener("error", fail);
    render();
    return () => { active = false; googleCodeClient.current = null; script.removeEventListener("load", render); script.removeEventListener("error", fail); };
  }, [isLogin]);

  useEffect(() => () => window.clearTimeout(autofillTimer.current), []);

  const switchMode = (nextMode) => {
    setError("");
    socialTicket.current = null;
    setLinkPending(false);
    setLinkPassword("");
    onModeChange(nextMode);
  };

  const requestEmailVerification = async () => {
    if (!email) {
      setError("이메일을 먼저 입력해 주세요.");
      return;
    }

    setError("");
    setVerificationMessage("");
    setIsSendingCode(true);
    try {
      const response = await fetch("/api/users/email-verifications", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email }),
      });
      if (!response.ok) {
        throw new Error(await readErrorMessage(response));
      }
      const result = await response.json().catch(() => ({}));
      if (result.delivery === "server-log" && result.devCode) {
        setVerificationCode("");
        setVerificationMessage("인증번호를 보냈어요. 5초 뒤 자동으로 입력돼요.");
        window.clearTimeout(autofillTimer.current);
        autofillTimer.current = window.setTimeout(() => {
          setVerificationCode(result.devCode);
          setVerificationMessage("인증번호가 자동으로 입력됐어요. [인증 확인]을 눌러 주세요.");
        }, DEV_CODE_AUTOFILL_DELAY);
      } else {
        setVerificationMessage("인증번호를 이메일로 보냈어요. 5분 안에 입력해 주세요.");
      }
    } catch (requestError) {
      setError(requestError.message || "인증번호 발송에 실패했어요.");
    } finally {
      setIsSendingCode(false);
    }
  };

  const confirmEmailVerification = async () => {
    if (!verificationCode.match(/^\d{6}$/)) {
      setError("인증번호 6자리를 입력해 주세요.");
      return;
    }

    setError("");
    setIsVerifyingCode(true);
    try {
      const response = await fetch("/api/users/email-verifications/confirm", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, code: verificationCode }),
      });
      if (!response.ok) {
        throw new Error(await readErrorMessage(response));
      }
      setEmailVerified(true);
      setVerificationMessage("이메일 인증이 완료됐어요.");
    } catch (requestError) {
      setError(requestError.message || "인증번호를 확인하지 못했어요.");
    } finally {
      setIsVerifyingCode(false);
    }
  };

  const handleLogin = async (event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const result = await loginAccount({
      userId: form.get("userId"),
      password: form.get("password"),
    });
    if (!result.ok) {
      setError(result.message);
      return;
    }
    onComplete(result.user, false);
  };

  const handleSocialLogin = (provider) => {
    const login = redirectLogins[provider];
    if (login) {
      if (!login.clientId) return setError(`${login.label} 로그인 설정이 필요해요.`);
      setError("");
      setSocialLoading(provider);
      login.start({ termsAccepted: socialTermsAccepted, askConsentAgain: askConsentAgain.current === provider });
      return;
    }
    setError(`${provider} 로그인은 준비 중이에요. 기본정보로 로그인해 주세요.`);
  };

  const handleSignup = async (event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const password = form.get("password")?.toString() ?? "";
    if (!emailVerified) {
      setError("이메일 인증을 먼저 완료해 주세요.");
      return;
    }
    if (password.length < 8) {
      setError("비밀번호는 8자 이상으로 입력해 주세요.");
      return;
    }
    if (password !== form.get("passwordConfirm")) {
      setError("비밀번호가 일치하지 않아요.");
      return;
    }
    const result = await registerAccount({
      email,
      userId: form.get("userId"),
      nickname: form.get("nickname"),
      password,
    });
    if (!result.ok) {
      setError(result.message);
      return;
    }
    switchMode("login");
  };

  return (
    <section className={`auth-v2 ${mode}`}>
      <style>{`
        .housing-app .auth-container{padding:0}
        .auth-v2{position:relative;display:grid;grid-template-columns:1fr 1fr;height:100vh;height:100dvh;overflow:hidden;background:var(--surface-page);font-family:Arial,"Noto Sans KR",sans-serif}
        .auth-v2 *{box-sizing:border-box}
        .auth-v2:before{content:"";position:absolute;z-index:0;top:-35%;left:-30%;width:80%;height:170%;border-radius:50%;background:linear-gradient(135deg,var(--color-primary),var(--color-primary));box-shadow:0 16px 45px rgb(var(--color-primary-rgb) / 0.322);transition:transform .7s cubic-bezier(.65,0,.35,1)}
        .auth-v2.signup:before{transform:translateX(100%)}
        .auth-v2-copy{position:relative;z-index:2;display:grid;place-items:center;padding:60px;color:#fff}
        .auth-v2-copy>div{width:min(100%,360px)}
        .auth-v2-copy h1{margin:0 0 16px;font-size:clamp(40px,4vw,62px);line-height:1.08;letter-spacing:-.07em}
        .auth-v2-copy p{margin:0;font-size:16px;line-height:1.7}
        .auth-v2-copy button{margin-top:26px;border:1px solid #fff;border-radius:999px;padding:12px 22px;background:transparent;color:#fff;font-weight:900}
        /* 카드는 화면 높이 안에서 가운데. 화면이 아주 낮을 때만 이 영역 안에서 스크롤된다(페이지는 스크롤되지 않음). */
        .auth-v2-card-wrap{position:relative;z-index:1;display:flex;flex-direction:column;min-height:0;overflow-y:auto;padding:clamp(12px,3vh,42px) 42px}
        .auth-v2-card{width:min(100%,460px);margin:auto;padding:clamp(20px,3.6vh,36px) 36px;border-radius:22px;background:var(--surface-card);box-shadow:0 18px 42px rgb(var(--color-primary-rgb) / 0.149)}
        .auth-v2-logo{display:block;margin-bottom:clamp(6px,1.6vh,20px);color:var(--color-text);font-size:18px;font-weight:900}
        .auth-v2-card h2{margin:0 0 clamp(8px,2vh,24px);color:var(--color-text);font-size:clamp(24px,3.4vh,30px);letter-spacing:-.06em}
        .auth-v2-field{display:grid;gap:clamp(4px,.7vh,7px);margin:clamp(6px,1.2vh,13px) 0;color:var(--color-text-secondary);font-size:13px;font-weight:800}
        .auth-v2-field input{width:100%;min-width:0;height:clamp(40px,5.4vh,47px);padding:0 14px;border:2px solid transparent;border-radius:9px;outline:0;background:var(--color-surface-soft);color:var(--color-text);font-size:14px}
        .auth-v2-field input:focus{border-color:var(--color-primary);background:var(--color-surface)}
        .auth-v2-verification{display:grid;grid-template-columns:1fr auto auto;gap:8px;align-items:end}
        .auth-v2-verification .auth-v2-field{margin:0}
        .auth-v2-mini-button{height:clamp(40px,5.4vh,47px);padding:0 12px;border:1px solid var(--color-primary);border-radius:9px;background:var(--color-surface);color:var(--color-primary-strong);font-size:12px;font-weight:900;white-space:nowrap}
        .auth-v2-verification-message{margin:4px 0 0;color:var(--color-primary-strong);font-size:12px;font-weight:800}
        /* 회원가입 입력칸: 두 칸씩, 카드가 좁으면 한 칸씩 */
        .auth-v2-fields{display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));column-gap:12px}
        .auth-v2-fields .auth-v2-field{min-width:0}
        .auth-v2-submit{width:100%;height:clamp(42px,5.6vh,48px);margin-top:clamp(4px,1vh,10px);border:0;border-radius:9px;background:var(--color-primary-strong);color:#fff;font-size:15px;font-weight:900}
        .auth-v2-options{display:flex;justify-content:space-between;align-items:center;margin:clamp(8px,1.6vh,16px) 0;color:var(--color-text-muted);font-size:12px}
        .auth-v2-options label,.auth-v2-agree{display:flex;align-items:center;gap:7px}
        .auth-v2-options input,.auth-v2-agree input{accent-color:var(--color-primary)}
        .auth-v2-link{border:0;background:transparent;color:var(--color-primary-strong);font-weight:900}
        .auth-v2-divider{display:flex;align-items:center;gap:10px;margin:clamp(10px,2vh,22px) 0 clamp(8px,1.4vh,14px);color:var(--color-text-muted);font-size:11px}
        .auth-v2-divider:before,.auth-v2-divider:after{content:"";height:1px;flex:1;background:var(--color-background)}
        .auth-v2-socials{display:grid;grid-template-columns:1fr;gap:9px}
        .auth-v2-socials button{display:flex;align-items:center;justify-content:center;gap:9px;height:clamp(38px,5vh,45px);border:1px solid var(--color-border);border-radius:8px;background:var(--color-surface);color:var(--color-text);font-size:13px;font-weight:800}
        .auth-v2-socials img{width:18px;height:18px}
        .auth-v2-switch{margin:clamp(10px,2vh,21px) 0 0;text-align:center;color:var(--color-text-muted);font-size:13px}
        .auth-v2-agree{margin:clamp(8px,1.5vh,15px) 0;color:var(--color-text-muted);font-size:12px}
        .auth-v2-error{font-size:12px}
        .auth-link-dialog{width:min(440px,calc(100vw - 32px));max-height:calc(100dvh - 32px);box-sizing:border-box;overflow:auto;padding:28px;border:1px solid var(--color-border);border-radius:16px;background:var(--color-surface);color:var(--color-text);box-shadow:0 20px 60px #0003}
        .auth-link-dialog::backdrop{background:#0008}
        .auth-link-head{display:flex;align-items:flex-start;justify-content:space-between;gap:16px}
        .auth-link-head h2{margin:0;font-size:21px;letter-spacing:-.03em}
        .auth-link-close{width:34px;height:34px;flex:none;border:0;border-radius:8px;background:transparent;color:var(--color-text-muted);font-size:24px;line-height:1;cursor:pointer}
        .auth-link-close:hover{background:var(--color-background);color:var(--color-text)}
        .auth-link-description{margin:10px 0 22px;color:var(--color-text-muted);font-size:14px;line-height:1.6}
        .auth-link-fields{display:grid;gap:14px}
        .auth-link-actions{display:flex;gap:10px;margin-top:22px}
        .auth-link-actions button{height:44px;border-radius:8px;font-size:14px;font-weight:800;cursor:pointer}
        .auth-link-cancel{flex:1;border:1px solid var(--color-border);background:var(--color-surface);color:var(--color-text)}
        .auth-link-submit{flex:2;border:1px solid var(--color-primary-strong);background:var(--color-primary-strong);color:#fff}
        .auth-link-actions button:disabled{opacity:.55;cursor:wait}
        .auth-link-dialog :focus-visible{outline:2px solid var(--color-primary);outline-offset:2px}
        .auth-v2.signup .auth-v2-copy{grid-column:2;grid-row:1}
        .auth-v2.signup .auth-v2-card-wrap{grid-column:1;grid-row:1}
        @media(min-width:901px){
          .auth-v2-field{font-size:14px}
          .auth-v2-field input{font-size:16px}
          .auth-v2-options,.auth-v2-divider,.auth-v2-switch,.auth-v2-agree,.auth-v2-verification-message{font-size:14px;line-height:1.5}
          .auth-v2-mini-button,.auth-v2-socials button{font-size:14px}
          .auth-v2-error{font-size:14px;line-height:1.5}
        }
        /* 태블릿·모바일: 위쪽 차콜 헤더 + 그 아래 카드 */
        @media(max-width:900px){
          .auth-v2{display:flex;flex-direction:column}
          .auth-v2:before{display:none}
          .auth-v2-copy{z-index:0;flex:none;display:block;padding:clamp(18px,4vh,44px) 24px clamp(40px,7vh,64px);background:linear-gradient(135deg,var(--color-primary),var(--color-primary-strong));border-radius:0 0 28px 28px}
          .auth-v2-copy>div{width:auto}
          .auth-v2-copy h1{margin:0;font-size:clamp(26px,4.4vh,35px)}
          .auth-v2-copy p{display:none}
          .auth-v2-copy button{margin-top:clamp(8px,1.6vh,14px);padding:8px 16px}
          .auth-v2-card-wrap{flex:1;margin-top:-28px;padding:0 16px clamp(12px,2.4vh,24px)}
          .auth-v2-card{margin:0 auto auto;padding:clamp(16px,2.8vh,28px) 20px}
          .auth-v2.signup .auth-v2-copy,.auth-v2.signup .auth-v2-card-wrap{grid-column:auto;grid-row:auto}
        }
      `}</style>
      <div className="auth-v2-copy">
        <div>
          <h1>{isLogin ? "Welcome" : "Join with us"}</h1>
          <p>
            {isLogin ? (
              <>
                나에게 맞는 월세 원룸과
                <br />
                청년 주거 혜택을 찾아보세요.
              </>
            ) : (
              <>
                더 나은 주거 선택의 시작을
                <br />
                함께 준비해 보세요.
              </>
            )}
          </p>
          <button
            type="button"
            onClick={() => switchMode(isLogin ? "signup" : "login")}
          >
            {isLogin ? "회원가입하기" : "로그인하기"}
          </button>
        </div>
      </div>
      <div className="auth-v2-card-wrap">
        {isLogin ? (
          <form
            className="auth-v2-card"
            onSubmit={handleLogin}
          >
            <strong className="auth-v2-logo">MOA:ON</strong>
            <h2>로그인</h2>
            <label className="auth-v2-field">
              사용자 ID
              <input name="userId" placeholder="사용자 ID" required />
            </label>
            <label className="auth-v2-field">
              비밀번호
              <input name="password" type="password" placeholder="비밀번호" required />
            </label>
            <div className="auth-v2-options">
              <span>브라우저 탭을 닫으면 로그아웃됩니다.</span>
              <button className="auth-v2-link" type="button" onClick={() => setError("비밀번호 찾기는 준비 중이에요.")}>비밀번호 찾기</button>
            </div>
            {error && <p className="auth-v2-error" role="alert" style={{ margin: "0 0 12px", color: "#c45e4f", fontWeight: 800 }}>{error}</p>}
            <button className="auth-v2-submit cta-button" type="submit">
              로그인
            </button>
            <div className="auth-v2-divider">또는 소셜 계정으로 로그인</div>
            <div className="auth-v2-socials">
              {import.meta.env.VITE_GOOGLE_CLIENT_ID ? (
                <button type="button" onClick={handleGoogleLogin} disabled={Boolean(socialLoading)} aria-busy={socialLoading === "google"}>
                  <img src="https://developers.google.com/identity/images/g-logo.png" alt="" />
                  {socialLoading === "google" ? "Google 로그인 중…" : "Google로 로그인"}
                </button>
              ) : (
                <button type="button" disabled>Google 로그인 설정 필요</button>
              )}
              {socialLogins.map(([provider, label, icon]) => (
                <button key={provider} type="button" onClick={() => handleSocialLogin(provider)} disabled={Boolean(socialLoading)} aria-busy={socialLoading === provider}>
                  <img src={icon} alt="" />
                  {socialLoading === provider ? `${label} 로그인 중…` : label}
                </button>
              ))}
            </div>
            <label className="auth-v2-agree">
              <input type="checkbox" checked={socialTermsAccepted} onChange={(event) => setSocialTermsAccepted(event.target.checked)} /> 소셜 계정으로 처음 가입할 때 필수 약관에 동의합니다
            </label>
            <p className="auth-v2-switch">
              아직 회원이 아니신가요?{" "}
              <button
                className="auth-v2-link"
                type="button"
                onClick={() => switchMode("signup")}
              >
                회원가입
              </button>
            </p>
          </form>
        ) : (
          <form
            className="auth-v2-card"
            onSubmit={handleSignup}
          >
            <strong className="auth-v2-logo">MOA:ON</strong>
            <h2>회원가입</h2>
            <div className="auth-v2-fields" style={{ gridTemplateColumns: "1fr" }}>
              <label className="auth-v2-field">
                이메일
                <input
                  name="email"
                  type="email"
                  placeholder="이메일"
                  value={email}
                  onChange={(event) => {
                    setEmail(event.target.value);
                    setEmailVerified(false);
                    setVerificationMessage("");
                    window.clearTimeout(autofillTimer.current);
                  }}
                  required
                />
              </label>
              <div className="auth-v2-verification">
                <label className="auth-v2-field">
                  이메일 인증번호
                  <input
                    inputMode="numeric"
                    maxLength="6"
                    placeholder="6자리 인증번호"
                    value={verificationCode}
                    onChange={(event) => setVerificationCode(event.target.value.replace(/\D/g, ""))}
                    disabled={emailVerified}
                  />
                </label>
                {emailVerified ? (
                  <span className="auth-v2-mini-button" style={{ display: "grid", placeItems: "center", gridColumn: "span 2" }}>인증 완료</span>
                ) : (
                  <>
                  <button className="auth-v2-mini-button" type="button" onClick={requestEmailVerification} disabled={isSendingCode}>
                    {isSendingCode ? "발송 중" : verificationMessage ? "재발송" : "인증번호 받기"}
                  </button>
                  <button className="auth-v2-mini-button" type="button" onClick={confirmEmailVerification} disabled={isVerifyingCode}>
                    {isVerifyingCode ? "확인 중" : "인증 확인"}
                  </button>
                  </>
                )}
              </div>
              {verificationMessage && <p className="auth-v2-verification-message">{verificationMessage}</p>}
              <label className="auth-v2-field">
                사용자 ID
                <input name="userId" placeholder="사용할 ID" minLength="3" required />
              </label>
              <label className="auth-v2-field">
                닉네임
                <input name="nickname" placeholder="닉네임" minLength="2" required />
              </label>
              <label className="auth-v2-field">
                비밀번호
                <input name="password" type="password" placeholder="8자 이상" minLength="8" required />
              </label>
              <label className="auth-v2-field">
                비밀번호 확인
                <input name="passwordConfirm" type="password" placeholder="한 번 더 입력" required />
              </label>
            </div>
            <label className="auth-v2-agree">
              <input type="checkbox" required /> 필수 약관에 동의합니다
            </label>
            {error && <p className="auth-v2-error" role="alert" style={{ margin: "0 0 12px", color: "#c45e4f", fontWeight: 800 }}>{error}</p>}
            <button className="auth-v2-submit cta-button" type="submit">
              회원가입 완료
            </button>
            <p className="auth-v2-switch">
              이미 계정이 있나요?{" "}
              <button
                className="auth-v2-link"
                type="button"
                onClick={() => switchMode("login")}
              >
                로그인
              </button>
            </p>
          </form>
        )}
      </div>
      <dialog ref={linkDialog} className="auth-link-dialog" aria-labelledby="auth-link-title" aria-describedby="auth-link-description"
        onCancel={(event) => { event.preventDefault(); closeSocialLink(); }}>
        <form onSubmit={(event) => { event.preventDefault(); handleSocialLink(); }}>
          <div className="auth-link-head">
            <h2 id="auth-link-title">기존 계정에 {linkLabel} 연결</h2>
            <button className="auth-link-close" type="button" onClick={closeSocialLink} disabled={socialLoading === "social-link"} aria-label="닫기">×</button>
          </div>
          <p id="auth-link-description" className="auth-link-description">이미 가입된 이메일이에요. 기존 계정의 ID와 비밀번호를 확인한 뒤 {linkLabel} 계정을 연결합니다.</p>
          <div className="auth-link-fields">
            <label className="auth-v2-field">기존 사용자 ID
              <input value={linkUserId} onChange={(event) => setLinkUserId(event.target.value)} autoComplete="username" autoFocus />
            </label>
            <label className="auth-v2-field">기존 비밀번호
              <input type="password" value={linkPassword} onChange={(event) => setLinkPassword(event.target.value)} autoComplete="current-password" />
            </label>
          </div>
          {linkError && <p className="auth-v2-error" role="alert" style={{ color: "#c45e4f", fontWeight: 800 }}>{linkError}</p>}
          <div className="auth-link-actions">
            <button className="auth-link-cancel" type="button" onClick={closeSocialLink} disabled={socialLoading === "social-link"}>취소</button>
            <button className="auth-link-submit" type="submit" disabled={Boolean(socialLoading)}>{socialLoading === "social-link" ? "연결 중…" : "계정 연결"}</button>
          </div>
        </form>
      </dialog>
    </section>
  );
}

export default AuthPage;
