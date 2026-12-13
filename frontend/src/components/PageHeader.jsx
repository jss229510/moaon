import React from "react";
import "./PageHeader.css";

function PageHeader({ title, description, children }) {
  return (
    <header className="page-header">
      <h1>{title}</h1>
      <p>{description}</p>
      {children && <div className="page-header-extra">{children}</div>}
    </header>
  );
}

export default PageHeader;
