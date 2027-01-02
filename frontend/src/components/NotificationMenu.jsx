// 알림 메뉴 컴포넌트를 표시합니다.
import React, { useEffect, useRef, useState } from "react";
import { FaRegBell } from "react-icons/fa";
import { FiCalendar, FiChevronRight, FiFileText, FiGift, FiSettings, FiX } from "react-icons/fi";
import { countUnread, notificationTarget } from "../features/notifications/notificationInbox";
import useNotifications from "../features/notifications/useNotifications";
import "./NotificationMenu.css";

const typeViews = {
  schedule: [FiCalendar, "일정"],
  policy: [FiGift, "정책 마감"],
  document: [FiFileText, "서류"],
};

function Blank({ title, children, action }) {
  return <div className="notification-blank">
    <span className="notification-blank-icon"><FaRegBell aria-hidden="true" /></span>
    <strong>{title}</strong>
    <p>{children}</p>
    {action}
  </div>;
}

function NotificationInbox({ signedIn, items, status, onRetry, onOpen, onReadAll }) {
  if (!signedIn) return <Blank title="로그인하면 알림을 볼 수 있어요">다가오는 일정과 관심 정책의 신청 마감일을 알려드려요.</Blank>;
  if (status === "loading") return <p className="notification-status" role="status">알림을 불러오고 있어요.</p>;
  if (status === "error") return <Blank title="알림을 불러오지 못했어요"
    action={<button className="notification-link" type="button" onClick={onRetry}>다시 불러오기</button>}>잠시 후 다시 시도해 주세요.</Blank>;
  if (!items.length) return <Blank title="지금은 새로운 알림이 없어요">일정과 관심 정책의 신청 마감이 7일 앞으로 다가오면 알려드려요.</Blank>;
  const unread = countUnread(items);
  return <div className="notification-inbox">
    <div className="notification-inbox-head">
      <strong>알림</strong>
      <button type="button" disabled={!unread} onClick={onReadAll}>모두 읽음</button>
    </div>
    <ul>{items.map((item) => {
      const [Icon, label] = typeViews[item.type];
      return <li key={item.id}><button type="button" className={`notification-item${item.read ? "" : " unread"}`} onClick={() => onOpen(item)}>
        <span className="notification-icon"><Icon aria-hidden="true" /></span>
        <span className="notification-body"><b>{item.title}</b><span>{item.message}</span><small>{label} · {item.read ? "읽음" : "읽지 않음"}</small></span>
        <FiChevronRight className="notification-go" aria-hidden="true" />
      </button></li>;
    })}</ul>
  </div>;
}

function NotificationMenu({ user, onNavigate }) {
  const [isOpen, setIsOpen] = useState(false);
  const menuRef = useRef(null);
  const { items, status, refresh, markRead } = useNotifications(user?.userId);
  const unreadCount = countUnread(items);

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

  const toggle = () => {
    if (!isOpen) refresh();
    setIsOpen(!isOpen);
  };
  const moveTo = (step, changes) => {
    setIsOpen(false);
    onNavigate(step, changes);
  };
  const open = (item) => {
    if (!item.read) markRead([item.id]);
    moveTo(...notificationTarget(item));
  };

  return (
    <div className="notification-menu" ref={menuRef}>
      <button
        className={`header-notification-button ${isOpen ? "active" : ""}`}
        type="button"
        aria-label={unreadCount ? `알림 ${unreadCount}개 읽지 않음` : "알림"}
        aria-expanded={isOpen}
        aria-haspopup="true"
        onClick={toggle}
      >
        <FaRegBell aria-hidden="true" />
        {unreadCount > 0 && <span className="notification-count">{unreadCount > 99 ? "99+" : unreadCount}</span>}
      </button>

      {isOpen && (
        <div className="notification-panel" role="dialog" aria-label="알림">
          <NotificationInbox signedIn={Boolean(user)} items={items} status={status} onRetry={refresh} onOpen={open}
            onReadAll={() => markRead(items.filter((item) => !item.read).map((item) => item.id))} />
          <div className="notification-panel-foot">
            {user ? <button className="notification-settings" type="button" onClick={() => moveTo("notifications")}><FiSettings aria-hidden="true" />알림 수신 설정</button>
              : <button className="notification-settings" type="button" onClick={() => moveTo("login")}>로그인</button>}
            <button className="notification-close" type="button" aria-label="닫기" title="닫기" onClick={() => setIsOpen(false)}><FiX aria-hidden="true" /></button>
          </div>
        </div>
      )}
    </div>
  );
}

export default NotificationMenu;
