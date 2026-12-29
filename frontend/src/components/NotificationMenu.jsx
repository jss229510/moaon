// 알림 메뉴 컴포넌트를 표시합니다.
import React, { useEffect, useRef, useState } from "react";
import { FaRegBell } from "react-icons/fa";
import { FiFileText, FiGift, FiHome, FiSettings, FiTrendingUp } from "react-icons/fi";
import "./NotificationMenu.css";

const initialNotifications = [];

const typeIcons = {
  market: FiTrendingUp,
  property: FiHome,
  support: FiGift,
  document: FiFileText,
};

const linkedSteps = ["support", "documents", "contracts", "mypage", "moving-journey", "property-map-search"];

export function NotificationInbox({ notifications = initialNotifications, onNavigate }) {
  const [openId, setOpenId] = useState(null);
  const [readIds, setReadIds] = useState([]);

  if (!notifications.length) {
    return (
      <div className="notification-blank">
        <span className="notification-blank-icon"><FaRegBell aria-hidden="true" /></span>
        <strong>아직 받은 알림이 없어요</strong>
        <p>알림 기능은 준비 중이에요. 받고 싶은 알림은 미리 설정해 둘 수 있어요.</p>
      </div>
    );
  }

  const toggle = (id) => {
    setOpenId((current) => (current === id ? null : id));
    setReadIds((ids) => (ids.includes(id) ? ids : [...ids, id]));
  };

  return (
    <div className="notification-inbox">
      <ul>
        {notifications.map((item) => {
          const Icon = typeIcons[item.type] || FiFileText;
          const read = item.read || readIds.includes(item.id);
          const open = openId === item.id;
          return (
            <li key={item.id} className={open ? "open" : ""}>
              <button type="button" className={`notification-item${read ? "" : " unread"}`} aria-expanded={open} onClick={() => toggle(item.id)}>
                <span className={`notification-icon ${item.type || "document"}`}><Icon aria-hidden="true" /></span>
                <span className="notification-body">
                  <b>{item.title}</b>
                  <span>{item.message}</span>
                  <small>{item.date || item.time || "날짜 미제공"} · {read ? "읽음" : "읽지 않음"}</small>
                </span>
              </button>
              {open && linkedSteps.includes(item.step) && (
                <button type="button" className="notification-link" onClick={() => onNavigate(item.step)}>관련 화면 보기</button>
              )}
            </li>
          );
        })}
      </ul>
      <p className="notification-note">읽음 표시는 현재 화면에만 반영돼요.</p>
    </div>
  );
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
          <div className="notification-panel-head" aria-hidden="true" />
          <NotificationInbox notifications={notifications} onNavigate={step => { setIsOpen(false); onNavigate(step); }} />
          <div className="notification-panel-foot">
            <button type="button" className="notification-settings" onClick={() => { setIsOpen(false); onNavigate("notifications"); }}><FiSettings aria-hidden="true" />알림 수신 설정</button>
          </div>
        </div>
      )}
    </div>
  );
}

export default NotificationMenu;
