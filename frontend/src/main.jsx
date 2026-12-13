// React 앱을 브라우저에 연결합니다.
import React, { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./styles/index.css";
import App from "./App";
import AdminApp from "./admin/AdminApp";
import "./styles/theme.css";
import "./styles/tailwind.css";

createRoot(document.getElementById("root")).render(
  <StrictMode>
    {window.location.pathname.replace(/\/$/, "") === "/admin" ? <AdminApp /> : <App />}
  </StrictMode>,
);
