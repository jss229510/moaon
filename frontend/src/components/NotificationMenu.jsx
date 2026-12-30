// 알림 메뉴 컴포넌트를 표시합니다.
import React, { useEffect, useRef, useState } from "react";
import { FaRegBell } from "react-icons/fa";
import { FiFileText, FiGift, FiHome, FiSettings, FiTrendingUp, FiX } from "react-icons/fi";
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
  if (!notifications.length) return (
    <div className="notification-blank">
      <span className="notification-blank-icon"><FaRegBell aria-hidden="true" /></span>
      <strong>아직 받은 알림이 없어요</strong>
      <p>알림 기능은 준비 중이에요. 받고 싶은 알림은 미리 설정해 둘 수 있어요.</p>
    </div>
  );
  return <div className="notification-inbox">
    <ul>{notifications.map(item => {
      const Icon = typeIcons[item.type] || FiFileText;
      const read = item.read || readIds.includes(item.id);
      return <li key={item.id}><button type="button" className={`notification-item${read ? "" : " unread"}`} aria-expanded={selectedId === item.id} onClick={() => { setSelectedId(item.id); setReadIds(ids => ids.includes(item.id) ? ids : [...ids, item.id]); }}>
        <span className="notification-icon"><Icon aria-hidden="true" /></span>
        <span className="notification-body"><b>{item.title}</b><span>{item.message}</span><small>{item.date || item.time || "날짜 미제공"} · {read ? "읽음" : "읽지 않음"}</small></span>
      </button></li>;
    })}</ul>
    {selected && <section className="notification-detail" aria-label="알림 상세" aria-live="polite"><h3>{selected.title}</h3><p>{selected.message}</p><p>{selected.date || selected.time || "날짜 미제공"}</p>
      <div className="notification-detail-actions">
        {["support", "documents", "contracts", "mypage", "moving-journey", "property-map-search"].includes(selected.step) && <button className="notification-link" type="button" onClick={() => onNavigate(selected.step)}>관련 화면 보기</button>}
        <button className="notification-link" type="button" onClick={() => setSelectedId(null)}>상세 닫기</button>
      </div>
    </section>}
    <p className="notification-note">읽음 표시는 현재 화면에만 반영됩니다. 서버 알림 연동은 준비 중입니다.</p>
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
          <NotificationInbox notifications={notifications} onNavigate={step => { setIsOpen(false); onNavigate(step); }} />
          <div className="notification-panel-foot">
            <button className="notification-settings" type="button" onClick={() => { setIsOpen(false); onNavigate("notifications"); }}><FiSettings aria-hidden="true" />알림 수신 설정</button>
            <button className="notification-close" type="button" aria-label="닫기" title="닫기" onClick={() => setIsOpen(false)}><FiX aria-hidden="true" /></button>
          </div>
        </div>
      )}
    </div>
  );
}

export default NotificationMenu;
