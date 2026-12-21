// 화면 헤더 컴포넌트를 표시합니다.
import React from "react";
import "./PageHeader.css";

function PageHeader({ title, description, children }) {
  return (
    <header className="page-header">
      <h1>{title}</h1>
      {description && <p>{description}</p>}
      {children && <div className="page-header-extra">{children}</div>}
    </header>
  );
}

export default PageHeader;
