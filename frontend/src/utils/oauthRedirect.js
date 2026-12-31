// 외부 로그인 페이지로 이동했다가 돌아오는 소셜 로그인 흐름을 처리합니다.
const CALLBACK_PATH = /^\/oauth\/callback\/(naver|kakao)\/?$/;
const storageKey = (provider) => `housingOAuth:${provider}`;
let pendingCallback = null;

function redirectToProvider(provider, authorizeUrl, termsAccepted, extra) {
  const state = crypto.randomUUID();
  window.sessionStorage.setItem(storageKey(provider), JSON.stringify({ state, termsAccepted }));
  const params = new URLSearchParams({
    response_type: "code",
    redirect_uri: `${window.location.origin}/oauth/callback/${provider}`,
    state,
    ...extra,
  });
  window.location.assign(`${authorizeUrl}?${params}`);
}

export function startNaverLogin({ termsAccepted, askConsentAgain = false }) {
  redirectToProvider("naver", "https://nid.naver.com/oauth2.0/authorize", termsAccepted, {
    client_id: import.meta.env.VITE_NAVER_CLIENT_ID,
    // 이메일 제공을 거부했던 사용자에게 동의 화면을 다시 보여준다.
    ...(askConsentAgain && { auth_type: "reprompt" }),
  });
}

export function startKakaoLogin({ termsAccepted, askConsentAgain = false }) {
  redirectToProvider("kakao", "https://kauth.kakao.com/oauth/authorize", termsAccepted, {
    client_id: import.meta.env.VITE_KAKAO_LOGIN_CLIENT_ID,
    ...(askConsentAgain && { scope: "account_email" }),
  });
}

// 앱을 그리기 전에 한 번 호출한다. 인증 코드가 주소와 방문 기록에 남지 않도록 바로 지운다.
export function captureOAuthCallback() {
  const provider = window.location.pathname.match(CALLBACK_PATH)?.[1];
  if (!provider) return;
  const params = new URLSearchParams(window.location.search);
  window.history.replaceState(null, "", "/");

  let saved = null;
  try {
    saved = JSON.parse(window.sessionStorage.getItem(storageKey(provider)));
  } catch { /* 저장값이 손상되면 아래에서 거부한다. */ }
  window.sessionStorage.removeItem(storageKey(provider));

  const result = { provider, termsAccepted: saved?.termsAccepted === true };
  const code = params.get("code");
  if (!saved?.state || params.get("state") !== saved.state) result.error = "로그인 요청을 확인하지 못했어요. 다시 시도해 주세요.";
  else if (params.get("error") === "access_denied") result.error = "로그인을 취소했어요.";
  else if (params.has("error") || !code) result.error = "인증 정보를 받지 못했어요. 다시 시도해 주세요.";
  else Object.assign(result, { code, state: saved.state });
  pendingCallback = result;
}

// 인증 코드는 한 번만 쓸 수 있으므로 꺼내면서 비운다.
export function takeOAuthCallback() {
  const result = pendingCallback;
  pendingCallback = null;
  return result;
}
