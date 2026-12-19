// 알림 메뉴 컴포넌트를 표시합니다.
import React, { useEffect, useRef, useState } from "react";
import { FaRegBell } from "react-icons/fa";
import { FiFileText, FiGift, FiHome, FiTrendingUp } from "react-icons/fi";
import "./NotificationMenu.css";

const initialNotifications = [];

const typeIcons = {
  market: FiTrendingUp,
  property: FiHome,
  support: FiGift,
  document: FiFileText,
};

export function NotificationInbox({ notifications = initialNotifications, onNavigate }) {
  const [selectedId, setSelectedId] = useState(null);
  const [readIds, setReadIds] = useState([]);
  const selected = notifications.find(item => item.id === selectedId);
  if (!notifications.length) return <p className="notification-empty">표시할 알림이 없습니다. 알림 서비스 연결 후 정책·이사·계약·개인 일정 알림을 확인할 수 있어요.</p>;
  return <div className="notification-inbox">
    <ul>{notifications.map(item => {
      const Icon = typeIcons[item.type] || FiFileText;
      const read = item.read || readIds.includes(item.id);
      return <li key={item.id}><button type="button" className={read ? "" : "unread"} onClick={() => { setSelectedId(item.id); setReadIds(ids => ids.includes(item.id) ? ids : [...ids, item.id]); }}>
        <Icon aria-hidden="true" /><span className="notification-body"><b>{item.title}</b><span>{item.message}</span><small>{item.date || item.time || "날짜 미제공"} · {read ? "읽음" : "읽지 않음"}</small></span>
      </button></li>;
    })}</ul>
    {selected && <section className="notification-detail" aria-label="알림 상세" aria-live="polite"><h3>{selected.title}</h3><p>{selected.message}</p><p>{selected.date || selected.time || "날짜 미제공"}</p>
      {["support", "documents", "contracts", "mypage", "moving-journey", "property-map-search"].includes(selected.step) && <button type="button" onClick={() => onNavigate(selected.step)}>관련 화면 보기</button>}
      <button type="button" onClick={() => setSelectedId(null)}>상세 닫기</button>
    </section>}
    <p className="notification-empty">읽음 표시는 현재 화면에만 반영됩니다. 서버 알림 연동은 준비 중입니다.</p>
  </div>;
}

function NotificationMenu({ onNavigate, notifications = initialNotifications }) {
  const [isOpen, setIsOpen] = useState(false);
  const menuRef = useRef(null);
  const unreadCount = notifications.filter((item) => !item.read).length;

  useEffect(() => {
    if (!isOpen) return undefined;
    const closeOnOutsideClick = (event) => {
      if (!menuRef.current?.contains(event.target)) setIsOpen(false);
    };
    const closeOnEscape = (event) => {
      if (event.key === "Escape") setIsOpen(false);
    };
    document.addEventListener("mousedown", closeOnOutsideClick);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("mousedown", closeOnOutsideClick);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [isOpen]);

  return (
    <div className="notification-menu" ref={menuRef}>
      <button
        className={`header-notification-button ${isOpen ? "active" : ""}`}
        type="button"
        aria-label={unreadCount ? `알림 ${unreadCount}개 읽지 않음` : "알림"}
        aria-expanded={isOpen}
        aria-haspopup="true"
        onClick={() => setIsOpen((open) => !open)}
      >
        <FaRegBell aria-hidden="true" />
        {unreadCount > 0 && <span className="notification-count">{unreadCount}</span>}
      </button>

      {isOpen && (
        <div className="notification-panel" role="dialog" aria-label="알림">
          <div className="notification-panel-head">
            <b>알림</b>
            <button type="button" onClick={() => setIsOpen(false)}>닫기</button>
          </div>
          <NotificationInbox notifications={notifications} onNavigate={step => { setIsOpen(false); onNavigate(step); }} />
          <button type="button" onClick={() => { setIsOpen(false); onNavigate("notifications"); }}>알림 수신 설정</button>
        </div>
      )}
    </div>
  );
}

export default NotificationMenu;
