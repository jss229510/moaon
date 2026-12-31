// React 앱을 브라우저에 연결합니다.
import React, { lazy, StrictMode, Suspense } from "react";
import { createRoot } from "react-dom/client";
import { AppSkeleton } from "./components/PageSkeleton";
import { getCurrentUser } from "./utils/authStore";
import { captureOAuthCallback } from "./utils/oauthRedirect";
import "./styles/index.css";
import "./styles/theme.css";
import "./styles/tailwind.css";

const App = lazy(() => import("./App"));
const AdminApp = lazy(() => import("./admin/AdminApp"));
const isAdmin = window.location.pathname.replace(/\/$/, "") === "/admin";
// 새로고침하면 보고 있던 화면의 스켈레톤을, 로그인 전이면 로그인 화면의 스켈레톤을 보여 줍니다.
const saved = getCurrentUser() ? window.history.state?.passNavigation : null;
const navigation = isAdmin ? { step: "admin" } : saved ?? { step: "login" };

captureOAuthCallback();

createRoot(document.getElementById("root")).render(
  <StrictMode>
    <Suspense fallback={<AppSkeleton navigation={navigation} />}>
      {isAdmin ? <AdminApp /> : <App />}
    </Suspense>
  </StrictMode>,
);
