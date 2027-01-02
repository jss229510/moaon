// 헤더 컴포넌트를 표시합니다.
import React, { useLayoutEffect, useRef, useState } from "react";
import NotificationMenu from "./NotificationMenu";
import SessionExpiry from "./SessionExpiry";
import logoImage from "../assets/moaon-logo.svg";

function Header({ activeStep, onNavigate, onOpenScreen, onNotify, onOpenJourney, user, onLogout }) {
  const navRef = useRef(null);
  const menuRef = useRef(null);
  const [collapsed, setCollapsed] = useState(false);

  useLayoutEffect(() => {
    const nav = navRef.current;
    const menu = menuRef.current;
    const update = () => setCollapsed(menu.offsetWidth + 8 > nav.clientWidth);
    const observer = new ResizeObserver(update);
    observer.observe(nav);
    observer.observe(menu);
    update();
    return () => observer.disconnect();
  }, []);

  const menuItems = [
    ["매물 검색", "property-map-search"],
    ["주거지원 정책", "support"],
    ["서류 검토", "documents"],
    ["고객센터", "customer-center"],
  ];

  const moveTo = (label, step) => {
    if (step) {
      onNavigate(step);
      return;
    }
    onNotify(`${label} 기능은 다음 화면에서 제공할 예정입니다.`);
  };

  return (
    <header className="header">
      <button className="logo" type="button" onClick={() => onNavigate("landing")}>
        <img src={logoImage} alt="MOA:ON 홈" width="316" height="246" />
      </button>
      {onOpenJourney && (
        <button
          className="header-journey-link"
          type="button"
          aria-current={activeStep === "moving-journey" ? "page" : undefined}
          onClick={onOpenJourney}
        >
          이사 여정
        </button>
      )}
      <nav ref={navRef} aria-label="주 메뉴" inert={collapsed}>
        <div ref={menuRef} className="header-menu">
          {menuItems.map(([label, step]) => (
            <button
              className={step === activeStep ? "active" : ""}
              key={label}
              onClick={() => moveTo(label, step)}
            >
              {label}
            </button>
          ))}
        </div>
      </nav>
      <div className="header-actions">
        {user ? <>
          <button className="header-avatar" type="button" onClick={() => onNavigate("mypage")} aria-label="마이페이지" title="마이페이지">{user.nickname?.trim().charAt(0) || "?"}</button>
          <div className="header-user-session">
            <SessionExpiry key={user.userId} onNotify={onNotify}>
              <button className="mypage-link" onClick={() => onNavigate("mypage")}>{user.nickname}님</button>
            </SessionExpiry>
          </div>
          <button className="login-link" onClick={onLogout}>로그아웃</button>
        </> : <>
          <button className="login-link" onClick={() => onNavigate("login")}>로그인</button>
          <button className="mypage-link" onClick={() => onNavigate("login")}>마이페이지</button>
        </>}
        <NotificationMenu user={user} onNavigate={onOpenScreen} />
      </div>
    </header>
  );
}

export default Header;
