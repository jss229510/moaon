// 알림 화면을 표시합니다.
import React, { useEffect, useMemo, useState } from "react";
import { FaBell, FaCheckCircle, FaFileAlt, FaMapMarkerAlt, FaRegCalendarAlt, FaRegEye } from "react-icons/fa";
import NotificationToggleRow from "../features/notifications/NotificationToggleRow";
import { loadUserState, saveUserState } from "../utils/userStateSync";

const initialSettings = {
  types: { schedule: true, policy: true, document: true, rent: true, checklist: false },
  threshold: 3,
  rooms: ["원룸", "오피스텔"],
  regionScope: "전체",
  channels: { email: false, push: false },
  quietHours: "22:00 - 08:00",
};

// soon인 항목은 아직 보낼 수 없어 켤 수 없게 둡니다.
const notificationTypes = [
  { key: "schedule", title: "일정·입주 예정일", description: "일정표에 적은 일정이 7일 앞으로 다가오면 알리고, 하루 전과 당일에 다시 알려드려요.", icon: FaRegCalendarAlt, preview: "이삿짐 견적 상담 · 내일이에요" },
  { key: "policy", title: "관심 정책 신청 마감", description: "저장한 정책의 신청 마감을 7일 전부터 알리고, 하루 전과 당일에 다시 알려드려요. 마감일이 적힌 공고만 알 수 있어요.", icon: FaCheckCircle, preview: "청년 월세 특별지원 신청 마감 · 7일 남았어요" },
  { key: "document", title: "계약서 요약 완료", description: "임대차계약서 요약이 끝나면 알려드려요.", icon: FaFileAlt, preview: "계약서 요약이 준비됐어요 · 임대차계약서_유성구.pdf" },
  { key: "rent", title: "관심 지역 월세 변동", description: "실제 시세 자료가 연결되면 알려드릴게요.", icon: FaMapMarkerAlt, soon: true },
];

function NotificationsPage({ embedded = false }) {
  const [settings, setSettings] = useState(initialSettings);
  const [savedSettings, setSavedSettings] = useState(initialSettings);
  const [preview, setPreview] = useState(null);
  const [toast, setToast] = useState("");
  const [saving, setSaving] = useState(false);
  const isDirty = useMemo(() => JSON.stringify(settings) !== JSON.stringify(savedSettings), [settings, savedSettings]);

  useEffect(() => {
    loadUserState("notifications")
      .then((value) => {
        if (!value || typeof value !== "object" || Array.isArray(value)) return;
        const restored = {
          ...initialSettings,
          ...value,
          types: { ...initialSettings.types, ...value.types },
          channels: { ...initialSettings.channels, ...value.channels },
        };
        setSettings(restored);
        setSavedSettings(restored);
      })
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    if (!toast) return undefined;
    const timer = window.setTimeout(() => setToast(""), 2200);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const updateType = (key, checked) => setSettings((value) => ({ ...value, types: { ...value.types, [key]: checked } }));
  const save = () => {
    if (saving) return;
    setSaving(true);
    saveUserState("notifications", settings)
      .then(() => {
        setSavedSettings(settings);
        setToast("알림 설정을 저장했어요.");
      })
      .catch(() => setToast("알림 설정을 저장하지 못했어요."))
      .finally(() => setSaving(false));
  };
  const cancel = () => setSettings(savedSettings);

  return (
    <section className={`notifications-page ${embedded ? "is-embedded" : ""}`}>
      <style>{`
        .notifications-page{max-width:1040px;margin:-42px auto 88px;color:#343330}.notifications-page.is-embedded{max-width:none;margin:0;padding-bottom:88px}.notifications-page.is-embedded .notifications-head{display:none}.notifications-page.is-embedded .notification-sticky{position:fixed;z-index:15;right:max(24px,calc((100vw - 1540px) / 2));bottom:18px;left:calc(max(24px,calc((100vw - 1540px) / 2)) + 246px);margin:0}.notifications-head h1{margin:0;font-size:32px;letter-spacing:-.055em}.notifications-head p{margin:9px 0 25px;color:#6a6762;font-size:14px}.notifications-grid{display:grid;gap:16px}.notification-card{padding:24px;border:1px solid #e4e3e0;border-radius:16px;background:var(--surface-card)}.notification-card-head{display:flex;justify-content:space-between;gap:16px;align-items:start;margin-bottom:17px}.notification-card h2{margin:0;font-size:19px;letter-spacing:-.04em}.notification-card-head p{margin:6px 0 0;color:#6a6762;font-size:12px}.notification-toggle-list{display:grid;gap:2px}.notification-toggle-row{display:grid;grid-template-columns:42px minmax(0,1fr) auto;gap:12px;align-items:center;padding:13px 0;border-top:1px solid #f6f6f4;cursor:pointer}.notification-toggle-row:first-child{border-top:0}.notification-toggle-icon{display:grid;place-items:center;width:36px;height:36px;border-radius:11px;background:#f6f4f0;color:#2a2826}.notification-toggle-copy strong,.notification-toggle-copy small{display:block}.notification-toggle-copy strong{font-size:14px}.notification-toggle-copy small{margin-top:4px;color:#6a6762;font-size:11px;line-height:1.45}.notification-toggle-row input,.notification-channel-row input{position:relative;width:42px;height:24px;margin:0;appearance:none;border:0;border-radius:999px;background:#d3d1cc;cursor:pointer;transition:background .2s}.notification-toggle-row input:after,.notification-channel-row input:after{content:"";position:absolute;top:3px;left:3px;width:18px;height:18px;border-radius:50%;background:var(--color-surface);box-shadow:0 1px 3px #23222026;transition:transform .2s}.notification-toggle-row input:checked,.notification-channel-row input:checked{background:#2a2826}.notification-toggle-row input:checked:after,.notification-channel-row input:checked:after{transform:translateX(18px)}.notification-preview-btn{border:1px solid #d3d1cc;border-radius:8px;padding:8px 10px;background:var(--color-surface);color:#2a2826;font-size:12px;font-weight:800}.notification-preview{margin-top:12px;padding:12px 14px;border-radius:5px 13px 13px;background:#f6f6f4;color:#4a4845;font-size:13px;line-height:1.55}.notification-preview b{display:block;margin-bottom:4px;color:#2a2826;font-size:11px}.notification-info{display:flex;gap:9px;align-items:center;margin-bottom:17px;padding:12px 13px;border:1px solid var(--color-border);border-radius:10px;background:var(--color-surface-soft);color:var(--color-text-secondary);font-size:13px;line-height:1.45}.notification-soon{display:inline-block;margin-left:7px;padding:3px 7px;border-radius:999px;background:var(--color-border);color:var(--color-text-secondary);font-size:11px;font-style:normal;font-weight:700;line-height:1.2}.notification-toggle-row.is-disabled{cursor:default}.notification-toggle-row.is-disabled input{cursor:not-allowed;opacity:.5}.notification-toggle-row.is-disabled .notification-toggle-icon,.notification-channel-row.is-soon>span{opacity:.6}.notification-channel-list{display:grid;gap:1px}.notification-channel-row{display:flex;justify-content:space-between;gap:12px;align-items:center;padding:12px 0;border-top:1px solid #f6f6f4;font-size:14px;font-weight:800}.notification-channel-row:first-child{border-top:0}.notification-sticky{position:sticky;z-index:5;bottom:16px;display:flex;justify-content:flex-end;gap:9px;margin-top:20px;padding:13px 16px;border:1px solid #e4e3e0;border-radius:13px;background:#fffffff5;box-shadow:0 10px 24px #23222015;backdrop-filter:blur(8px)}.notification-sticky button{padding:10px 14px;border:1px solid #d3d1cc;border-radius:8px;background:var(--color-surface);color:#4a4845;font-size:13px;font-weight:900}.notification-sticky .save{border-color:#2a2826;background:#2a2826;color:#fff}.notification-sticky button:disabled{opacity:.45;cursor:default}.notification-toast{position:fixed;z-index:20;right:24px;bottom:24px;padding:12px 15px;border-radius:9px;background:#232220;color:#fff;font-size:13px;font-weight:800;box-shadow:0 10px 22px #23222033}@media(max-width:760px){.notifications-page{margin:-15px 0 84px}.notifications-page.is-embedded{margin:0;padding-bottom:78px}.notifications-page.is-embedded .notification-sticky{right:12px;bottom:10px;left:12px}.notifications-head h1{font-size:27px}.notification-card{padding:19px}.notification-card-head{display:block}.notification-card-head p{margin-bottom:12px}.notification-toggle-row{grid-template-columns:38px minmax(0,1fr)}.notification-preview-btn{grid-column:2;justify-self:start}.notification-sticky{bottom:10px}.notification-toast{right:16px;bottom:16px}}
        .notifications-page.is-embedded{padding-bottom:0}.notifications-page.is-embedded .notification-sticky{position:static;display:flex;justify-content:flex-end;margin-top:20px;padding:0;border:0;border-radius:0;background:transparent;box-shadow:none;backdrop-filter:none}
        @media(max-width:760px){.notifications-page.is-embedded .notification-sticky{position:static;margin-top:16px;padding:0}}
      `}</style>

      <header className="notifications-head"><h1>알림 설정</h1><p>상단 종 아이콘에서 받을 알림을 고르세요.</p></header>
      {embedded && <div className="notification-info" role="note"><FaBell aria-hidden="true" />알림은 화면 위쪽 종 아이콘에서 볼 수 있어요.</div>}
      <div className="notifications-grid">
        <section className="notification-card"><div className="notification-card-head"><div><h2>알림 종류</h2>{!embedded && <p>받고 싶은 알림을 선택하세요.</p>}</div></div><div className="notification-toggle-list">{notificationTypes.map((item) => <React.Fragment key={item.key}><NotificationToggleRow icon={item.icon} title={item.title} description={item.description} checked={!item.soon && settings.types[item.key]} disabled={item.soon} onChange={(checked) => updateType(item.key, checked)} />{!item.soon && <button type="button" className={`notification-preview-btn${preview === item.key ? " open" : ""}`} aria-expanded={preview === item.key} onClick={() => setPreview(preview === item.key ? null : item.key)}><FaRegEye aria-hidden="true" />{preview === item.key ? "미리보기 닫기" : "알림 미리보기"}</button>}{preview === item.key && <div className="notification-preview"><b>알림 예시</b>{item.preview}</div>}</React.Fragment>)}</div></section>
        <section className="notification-card"><div className="notification-card-head"><div><h2>받는 방법</h2>{!embedded && <p>사이트를 열지 않아도 받는 방법은 준비하고 있어요.</p>}</div></div><div className="notification-channel-list">
          <div className="notification-channel-row"><span>사이트 안 알림</span><b>사용 중</b></div>
          <div className="notification-channel-row is-soon"><span>이메일</span><em className="notification-soon">준비 중</em></div>
          <div className="notification-channel-row is-soon"><span>브라우저 푸시</span><em className="notification-soon">준비 중</em></div>
        </div></section>
      </div>
      <footer className="notification-sticky"><button type="button" disabled={!isDirty || saving} onClick={cancel}>변경 취소</button><button type="button" className="save" disabled={!isDirty || saving} onClick={save}>{saving ? "저장 중…" : "저장"}</button></footer>
      {toast && <div className="notification-toast" role="status">{toast}</div>}
    </section>
  );
}

export default NotificationsPage;
