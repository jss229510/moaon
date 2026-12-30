// 마이페이지 왼쪽 메뉴입니다.
import React, { useEffect, useRef, useState } from "react";
import {
  FaChartBar,
  FaChevronDown,
  FaCommentDots,
  FaFileAlt,
  FaFolderOpen,
  FaHeart,
  FaHome,
  FaMapMarkerAlt,
  FaTruckMoving,
  FaUserCircle,
} from "react-icons/fa";

export const menus = [
  ["dashboard", "내 대시보드", FaHome],
  ["journey-dashboard", "이사 일정·현황", FaHome],
  ["maru", "개인비서 마루", FaCommentDots],
  ["conditions", "내 이사 조건", FaMapMarkerAlt],
  ["favorites", "관심 지역", FaHeart],
  ["history", "비교 기록", FaChartBar],
  ["policies", "관심 정책", FaHeart],
  ["documents", "계약서 분석 내역", FaFileAlt],
  ["account", "계정 정보", FaUserCircle],
];
// 사이드바는 단일 메뉴와 접히는 그룹으로 나눠 보여줍니다.
const menuGroups = [
  { id: "dashboard" },
  { id: "maru" },
  // 이사 관련 화면은 모두 '이사 관리'에 모으고, 실제 이사 순서(현황 → 조건 → 계약)대로 둡니다. 이사 체크리스트는 '이사 일정·현황' 화면 안에 있습니다.
  { id: "move", label: "이사 관리", icon: FaTruckMoving, items: ["journey-dashboard", "conditions", "documents"] },
  { id: "saved", label: "관심·기록", icon: FaFolderOpen, items: ["favorites", "history", "policies"] },
  { id: "account" },
];
const menuById = Object.fromEntries(menus.map((menu) => [menu[0], menu]));
// 다른 화면의 바로가기도 이 이름을 써서 메뉴·제목·바로가기가 서로 달라지지 않게 합니다.
export const menuLabel = (id) => menuById[id][1];
const groupOf = (section) => menuGroups.find((group) => group.items?.includes(section))?.id;

export default function MySidebar({ active, onSelect, userName }) {
  const [open, setOpen] = useState(() => new Set([groupOf(active) ?? "move"]));
  const navRef = useRef(null);
  // 모바일에서는 메뉴가 가로 탭으로 바뀌어 화면 밖으로 밀릴 수 있으므로, 지금 메뉴 탭을 가로 가운데로 옮깁니다(세로 스크롤은 건드리지 않습니다).
  useEffect(() => {
    const nav = navRef.current;
    const current = nav?.querySelector(".my-side-item.active");
    if (!nav || !current || nav.scrollWidth <= nav.clientWidth) return;
    const navBox = nav.getBoundingClientRect();
    const itemBox = current.getBoundingClientRect();
    nav.scrollLeft += itemBox.left - navBox.left - (navBox.width - itemBox.width) / 2;
  }, [active]);
  useEffect(() => {
    const group = groupOf(active);
    if (group) setOpen((current) => (current.has(group) ? current : new Set([...current, group])));
  }, [active]);
  const toggle = (id) =>
    setOpen((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const item = (id, sub = false) => {
    const [, label, Icon] = menuById[id];
    return (
      <button
        type="button"
        key={id}
        className={`my-side-item${sub ? " sub" : ""}${active === id ? " active" : ""}`}
        aria-current={active === id ? "page" : undefined}
        onClick={() => onSelect(id)}
      >
        {!sub && <Icon aria-hidden="true" />}
        <span>{label}</span>
      </button>
    );
  };
  return (
    <aside className="my-side" aria-label="마이페이지 메뉴">
      <div className="my-side-brand">
        <span className="my-side-avatar" aria-hidden="true">{(userName || "회").slice(0, 1)}</span>
        <div>
          <h1>마이페이지</h1>
          <p>{userName || "회원"}님</p>
        </div>
      </div>
      <nav ref={navRef} className="my-side-nav">
        {menuGroups.map((group) => {
          if (!group.items) return item(group.id);
          const Icon = group.icon;
          const expanded = open.has(group.id);
          const hasActive = group.items.includes(active);
          return (
            <div className={`my-side-group${expanded ? " open" : ""}${hasActive ? " has-active" : ""}`} key={group.id}>
              <button
                type="button"
                className="my-side-group-head"
                aria-expanded={expanded}
                aria-controls={`my-side-${group.id}`}
                onClick={() => toggle(group.id)}
              >
                <Icon aria-hidden="true" />
                <span>{group.label}</span>
                <FaChevronDown className="my-side-chevron" aria-hidden="true" />
              </button>
              <div className="my-side-sublist" id={`my-side-${group.id}`}>
                {group.items.map((id) => item(id, true))}
              </div>
            </div>
          );
        })}
      </nav>
    </aside>
  );
}
