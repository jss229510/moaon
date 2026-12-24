// React 앱을 브라우저에 연결합니다.
import React, { lazy, StrictMode, Suspense } from "react";
import { createRoot } from "react-dom/client";
import "./styles/index.css";
import "./styles/theme.css";
import "./styles/tailwind.css";

const App = lazy(() => import("./App"));
const AdminApp = lazy(() => import("./admin/AdminApp"));

createRoot(document.getElementById("root")).render(
  <StrictMode>
    <Suspense fallback={<p role="status">화면을 불러오고 있어요.</p>}>
      {window.location.pathname.replace(/\/$/, "") === "/admin" ? <AdminApp /> : <App />}
    </Suspense>
  </StrictMode>,
);
