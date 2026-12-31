// React 앱을 브라우저에 연결합니다.
import React, { lazy, StrictMode, Suspense } from "react";
import { createRoot } from "react-dom/client";
import { captureOAuthCallback } from "./utils/oauthRedirect";
import "./styles/index.css";
import "./styles/theme.css";
import "./styles/tailwind.css";

const App = lazy(() => import("./App"));
const AdminApp = lazy(() => import("./admin/AdminApp"));
// 마이페이지에서 새로고침하면 곧 스켈레톤이 나오므로, 그 전의 안내 문구는 화면에는 숨기고 스크린리더에만 알립니다.
const isMyPageReload = window.history.state?.passNavigation?.step === "mypage";

captureOAuthCallback();

createRoot(document.getElementById("root")).render(
  <StrictMode>
    <Suspense fallback={<p role="status" className={isMyPageReload ? "sr-only" : undefined}>화면을 불러오고 있어요.</p>}>
      {window.location.pathname.replace(/\/$/, "") === "/admin" ? <AdminApp /> : <App />}
    </Suspense>
  </StrictMode>,
);
