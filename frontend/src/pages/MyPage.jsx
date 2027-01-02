// 내 정보 화면을 표시합니다.
import React, { useEffect, useState } from "react";
import { FaBell, FaUserCircle } from "react-icons/fa";
import SavedPolicies from "../features/mypage/SavedPolicies";
import { sortSchedules, withSchedules } from "../features/mypage/ScheduleCalendarModal";
import ContractsPage from "./ContractsPage";
import PageHeader from "../components/PageHeader";
import NotificationsPage from "./NotificationsPage";
// 아래 CSS는 뒤의 파일이 앞의 규칙을 덮어쓰므로 import 순서를 바꾸지 마세요.
import "../styles/my-condition-insights.css";
import Dashboard from "../features/mypage/Dashboard";
import MaruAssistant from "../features/mypage/MaruAssistant";
import FavoriteRegions from "../features/mypage/FavoriteRegions";
import CompareHistory from "../features/mypage/CompareHistory";
import ConditionsDashboard from "../features/mypage/ConditionsDashboard";
import MoveChecklist from "../features/mypage/MoveChecklist";
import SupportPrep from "../features/mypage/SupportPrep";
import AccountSettings, { AccountGuideModal } from "../features/mypage/AccountSettings";
import MySidebar, { menus } from "../features/mypage/MySidebar";
import { formatRegionShort, loadMoveConditions } from "../utils/conditionsStore";
import { loadUserState } from "../utils/userStateSync";
import "../styles/my-dashboard.css";
import "../styles/favorite-regions.css";
import "../styles/compare-history.css";
import "../styles/condition-cost-snapshot.css";
import "../styles/move-checklist.css";
import "../styles/account-settings.css";
import "../styles/mypage-shell.css";
import "../styles/mypage-buttons.css";

// 개인비서 마루 페이지 안의 하위 탭입니다. 이사 준비·입주 후 관리는 사이드바 '이사 관리'로 옮겼습니다.
// 섹션 ID는 기존 바로가기(App·대시보드·알림)와 호환되도록 그대로 씁니다.
const maruSections = [
  ["maru", "마루 홈", FaUserCircle],
  ["alerts", "알림 설정", FaBell],
];
const maruSectionIds = new Set(maruSections.map(([id]) => id));
// 이사 체크리스트는 '이사 일정·현황' 화면 안에 있습니다. 아래 섹션으로 들어오는 링크(App·대시보드·마루 홈)는 그 화면을 열고 체크리스트의 해당 탭으로 이동합니다.
const checklistStageBySection = { checklist: "계약 전", moving: "이사 준비", "move-in": "입주 전후" };
const sectionAliases = Object.fromEntries(Object.keys(checklistStageBySection).map((id) => [id, "journey-dashboard"]));

function MaruHub({ active, onSelect, children }) {
  return (
    <section className="maru-hub">
      <nav className="maru-hub-tabs" aria-label="개인비서 마루 메뉴">
        {maruSections.map(([id, label, Icon]) => (
          <button
            type="button"
            key={id}
            className={active === id ? "active" : ""}
            aria-current={active === id ? "page" : undefined}
            onClick={() => onSelect(id)}
          >
            <Icon aria-hidden="true" />
            {label}
          </button>
        ))}
      </nav>
      <div className="maru-hub-body">{children}</div>
    </section>
  );
}
const defaultUserProfile = {
  name: "",
  email: "",
  income: "",
};

function loadUserProfile() {
  try {
    return {
      ...defaultUserProfile,
      ...JSON.parse(window.sessionStorage.getItem("housingUserProfile")),
    };
  } catch {
    return defaultUserProfile;
  }
}

function MyPage({
  active,
  onSectionChange,
  onNavigate,
  onOpenPolicy,
  onCompareRegions,
  onOpenRegionSearch,
  onEditCondition,
  onNotify,
  journeyPlan,
  confirmedSchedules,
  journeyPanel,
  onOpenJourney,
  onUpdateJourney,
  authUser,
}) {
  // 이사 조건은 온보딩과 같은 저장소(conditionsStore)를 쓴다. 수정 화면에서 돌아오면 다시 마운트되며 새로 읽는다.
  const [moveConditions] = useState(loadMoveConditions);
  const movePlaces = {
    currentResidence:
      formatRegionShort(moveConditions?.region) || "현재 거주지",
    desiredArea: moveConditions?.targetRegions.length
      ? moveConditions.targetRegions.map(formatRegionShort).join(", ")
      : "희망 지역",
  };
  const [userProfile, setUserProfile] = useState(loadUserProfile);
  const [profileLoad, setProfileLoad] = useState("loading");
  const [profileAttempt, setProfileAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    loadUserState("profile")
      .then((value) => {
        if (!active) return;
        if (value && typeof value === "object" && !Array.isArray(value)) {
          setUserProfile((current) => ({ ...current, ...value }));
        }
        setProfileLoad("ready");
      })
      .catch(() => { if (active) setProfileLoad("error"); });
    return () => { active = false; };
  }, [profileAttempt]);
  const section = sectionAliases[active] ?? active;
  const inMaru = maruSectionIds.has(section);
  const sideActive = inMaru ? "maru" : section;
  const current = menus.find(([id]) => id === sideActive) ?? menus[0];
  const go = onSectionChange;
  const maruPanel = () => {
    if (section === "alerts") return <NotificationsPage embedded />;
    return <MaruAssistant plan={journeyPlan} userName={authUser?.nickname} onOpenTab={go} onOpenJourney={onOpenJourney} onNavigate={onNavigate} onOpenPolicy={onOpenPolicy} onUpdatePlan={onUpdateJourney} />;
  };
  const panel = () => {
    if (inMaru) return <MaruHub active={section} onSelect={go}>{maruPanel()}</MaruHub>;
    if (active === "dashboard")
      return (
        <>
        <Dashboard
          onNavigate={onNavigate}
          onOpenTab={go}
          onCompareRegions={onCompareRegions}
          onOpenRegionSearch={onOpenRegionSearch}
          userName={authUser?.nickname || "회원"}
          plan={journeyPlan}
          onOpenJourney={onOpenJourney}
        />
        </>
      );
    if (active === "conditions")
      return (
        <ConditionsDashboard
          conditions={moveConditions}
          userProfile={userProfile}
          onEdit={onEditCondition}
          onNavigate={onNavigate}
        />
      );
    if (active === "favorites")
      return <FavoriteRegions onNavigate={onNavigate} />;
    if (active === "policies") return <SavedPolicies onNavigate={onNavigate} taskReceipts={journeyPlan?.policyTaskReceipts}
      schedules={journeyPlan?.schedules ?? []} confirmedSchedules={confirmedSchedules}
      onAddSchedule={entry => onUpdateJourney(plan => {
        if (plan.schedules?.some(item => item.id === entry.id)) return plan;
        return withSchedules(plan, list => sortSchedules([...list, entry]));
      })} />;
    if (active === "history") return <CompareHistory onNavigate={onNavigate} />;
    if (active === "documents")
      return <ContractsPage embedded onNavigate={onNavigate} />;
    if (section === "journey-dashboard")
      return journeyPanel(0, {
        supportPrep: <SupportPrep {...movePlaces} />,
        renderChecklist: (journey) => (
          <MoveChecklist onOpenTab={go} journey={journey} openStage={checklistStageBySection[active]} />
        ),
      });
    if (active === "account")
      return (
        <>
          <AccountSettings
            profile={userProfile}
            profileLoad={profileLoad}
            onReloadProfile={() => { setProfileLoad("loading"); setProfileAttempt(value => value + 1); }}
            setProfile={setUserProfile}
            onNotify={onNotify}
            conditions={moveConditions}
            onEditConsent={() => (moveConditions ? onEditCondition("consent") : onNavigate("onboarding"))}
          />
          <AccountGuideModal />
        </>
      );
    return <section className="my-panel"><h2>메뉴를 찾을 수 없습니다.</h2><button type="button" onClick={() => go("dashboard")}>내 대시보드로 이동</button></section>;
  };
  return (
    <section className="my-page">
      <style>{`.my-stats{display:grid;grid-template-columns:repeat(4,1fr);gap:12px;margin:16px 0}.my-stats button,.my-panel{border:1px solid #e4e3e0;border-radius:14px;background:var(--surface-card)}.my-stats button{padding:16px;text-align:left}.my-stats i{color:#2a2826;font-style:normal}.my-stats span,.my-stats b{display:block;margin-top:6px}.my-stats span,.my-panel p{color:#6a6762;font-size:12px}.my-stats b{font-size:19px}.my-panel{padding:25px}.my-panel h2{margin:0;font-size:21px}.my-panel p{margin:8px 0 18px}.my-panel dl{margin:0}.my-panel dl div,.my-list,.my-switch{display:flex;justify-content:space-between;gap:15px;align-items:center;padding:14px 0;border-top:1px solid #e4e3e0}.my-panel dl div:first-child,.my-list:first-of-type{border-top:0}.my-panel dt{color:#6a6762;font-size:13px}.my-panel dd{margin:0;font-weight:800;font-size:13px}.my-primary,.my-list button,.my-next button{padding:11px 14px;border:0;border-radius:8px;background:#2a2826;color:#fff;font-weight:900}.my-list i{color:#2a2826;font-style:normal}.my-list div{flex:1}.my-list b,.my-list span,.my-next b,.my-next span{display:block}.my-list span,.my-next span{margin-top:4px;color:#6a6762;font-size:12px}.my-check{display:block;padding:13px 0;border-top:1px solid #e4e3e0;font-size:14px;font-weight:800}.my-check input{margin-right:10px;accent-color:#2a2826}.my-switch input{accent-color:#2a2826}.my-field{display:grid;gap:7px;margin:13px 0;font-size:13px;font-weight:800}.my-field input{padding:11px;border:1px solid #e4e3e0;border-radius:8px}.my-progress{display:grid;grid-template-columns:repeat(4,1fr);gap:8px;margin:25px 0}.my-progress span{padding:10px;border-radius:8px;background:#f6f5f4;color:#6a6762;text-align:center;font-size:12px;font-weight:800}.my-progress .active{background:#e9e8e5;color:#2a2826}.my-next{display:flex;justify-content:space-between;align-items:center;gap:16px;padding:16px;border-radius:10px;background:#f1f1ef}.my-condition-head{display:flex;justify-content:space-between;gap:14px;align-items:start}.my-condition-head .my-primary{flex:none}.my-condition-edit{display:grid;grid-template-columns:1fr 1fr;gap:13px;margin-top:18px}.my-condition-edit label{display:grid;gap:6px;color:#4a4845;font-size:12px;font-weight:800}.my-condition-edit input,.my-condition-edit select{box-sizing:border-box;width:100%;padding:10px;border:1px solid #e4e3e0;border-radius:8px;color:#232220}.my-condition-edit .my-primary{grid-column:1/-1;justify-self:end}.my-condition-link{margin-top:18px;border:0;background:transparent;color:#2a2826;font-size:12px;font-weight:900}@media(max-width:760px){.my-stats{grid-template-columns:1fr 1fr}.my-progress{grid-template-columns:1fr 1fr}.my-next{display:block}.my-next button{margin-top:14px;width:100%}.my-condition-edit{grid-template-columns:1fr}.my-condition-edit .my-primary{width:100%}}`}</style>
      <MySidebar active={sideActive} onSelect={go} userName={authUser?.nickname} />
      <main className="my-content">
        <PageHeader title={current[1]} />
        {panel()}
      </main>
    </section>
  );
}

export default MyPage;
