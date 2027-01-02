import { taskMemory, newTaskId } from "./features/journey/taskMemory";
// 화면 경로와 공통 화면 상태를 관리합니다.
import React, { lazy, Suspense, useEffect, useRef, useState } from "react";
import Header from "./components/Header";
import MyPageSkeleton from "./components/MyPageSkeleton";
import PageSkeleton from "./components/PageSkeleton";
import JourneyWelcome from "./features/journey/JourneyWelcome";
import { properties } from "./data/housingData";
import LandingPage from "./pages/LandingPage";
import { createDemoPlan, demoScenario } from "./pages/MovingJourneyDemo";
import { wantsDirectListings } from "./features/journey/directListingCriteria";
import DirectListingSearch from "./features/journey/DirectListingSearch";
import { listingToHome } from "./features/journey/listingToHome";
import { mergeRankedHomes } from "./features/journey/mergeRankedHomes";
import { areaLocation, pickRecommendedListings, RECOMMEND_COUNT } from "./features/journey/recommendListings";
import { lifestyleFromFacilities, lifestyleTypes, preferencesKey } from "./features/journey/lifestylePreferences";
import { loadListings, loadMaruListingResults } from "./utils/loadListings";
import { FACILITY_TYPES, fetchNearbyFacilities } from "./utils/nearbyFacilities";
import { hydrateMoveConditions, markOnboardingDone } from "./utils/conditionsStore";
import { clearUserLocalData, getPendingJourney, pendingJourneyKey } from "./utils/userLocalData";
import { getCurrentUser, logoutAccount } from "./utils/authStore";
import { hydrateRecentRegionState } from "./utils/recentRegionsStore";
import { pageLayout } from "./utils/pageLayout";
import { loadUserState, saveUserState } from "./utils/userStateSync";

const AiRecommendationPage = lazy(() => import("./pages/AiRecommendationPage"));
const AuthPage = lazy(() => import("./pages/AuthPage"));
const CustomerCenterPage = lazy(() => import("./pages/CustomerCenterPage"));
const DocumentsPage = lazy(() => import("./pages/DocumentsPage"));
const CommunityQnaPage = lazy(() => import("./pages/CommunityQnaPage"));
const ContractsPage = lazy(() => import("./pages/ContractsPage"));
let LoadedMyPage = null;
const importMyPage = () => import("./pages/MyPage").then((module) => {
  LoadedMyPage = module.default;
  return module;
});
const MyPage = lazy(importMyPage);
const NotificationsPage = lazy(() => import("./pages/NotificationsPage"));
const MovingJourneyPage = lazy(() => import("./pages/MovingJourneyPage"));
const PropertyDetailPage = lazy(() => import("./pages/PropertyDetailPage"));
const PropertyMapSearchPage = lazy(() => import("./pages/PropertyMapSearchPage"));
const SupportPage = lazy(() => import("./pages/SupportPage"));
const OnboardingPage = lazy(() => import("./pages/OnboardingPage"));

const availableSteps = new Set(["landing", "login", "signup", "onboarding", "conditions-edit", "custom-analysis", "property-recommendations", "property-compare", "property-detail", "property-map-search", "support", "documents", "contracts", "mypage", "notifications", "customer-center", "community-qna", "moving-journey", "journey-analysis", "journey-support", "journey-documents"]);
const journeyStorageKey = "passMovingJourney";
const demoStorageKey = "passMovingJourneyBusanDemo";

const myPageSkeletonMs = 1000;

// 마이페이지를 열 때 아직 준비가 안 됐으면 스켈레톤을 최소 1초 보여 줍니다. 이미 준비됐으면 바로 화면을 엽니다.
function MyPageGate({ waiting, ...props }) {
  // 받아 둔 화면을 바로 써야 lazy가 스켈레톤을 한 번 더 띄우지 않습니다. 열린 뒤에는 바꾸지 않아 입력 상태가 유지됩니다.
  const [View, setView] = useState(() => (waiting ? null : LoadedMyPage));
  useEffect(() => {
    if (View) return;
    // 스켈레톤이 떠 있는 동안 화면 코드를 미리 받습니다. 실패는 lazy(MyPage)가 다시 처리합니다.
    importMyPage().catch(() => {});
    const timer = window.setTimeout(() => setView(() => LoadedMyPage ?? MyPage), myPageSkeletonMs);
    return () => window.clearTimeout(timer);
  }, [View]);
  if (waiting || !View) return <MyPageSkeleton />;
  return <Suspense fallback={<MyPageSkeleton />}><View {...props} /></Suspense>;
}

function getStoredDemoPlan() {
  try {
    return JSON.parse(window.sessionStorage.getItem(demoStorageKey)) ?? createDemoPlan();
  } catch {
    return createDemoPlan();
  }
}
const journeySteps = new Set(["moving-journey", "journey-analysis", "journey-support", "journey-documents"]);
function journeyAgent(step, view) {
  if (step === "journey-analysis") return "homes";
  return step === "moving-journey" ? ({ 1: "homes", 2: "homes", 3: "contract", 6: "policy" })[view] : null;
}

function getStoredJourney() {
  const empty = { area: null, regions: {}, dates: {} };
  try {
    const saved = JSON.parse(window.localStorage.getItem(journeyStorageKey));
    return saved?.regions && saved?.dates ? { ...empty, ...saved } : empty;
  } catch {
    return empty;
  }
}

const legacyStepMap = {
  home: "property-map-search",
  "ai-recommend": "custom-analysis",
  recommend: "property-map-search",
  compare: "property-map-search",
  detail: "property-detail",
  guide: "customer-center",
};

function getStoredStep() {
  const savedStep = window.sessionStorage.getItem("housingActiveStep");
  const migratedStep = legacyStepMap[savedStep] ?? savedStep;
  return availableSteps.has(migratedStep) ? migratedStep : "login";
}

function getStoredProperty() {
  const savedPropertyId = window.sessionStorage.getItem("housingSelectedProperty");
  return properties.find((property) => property.id === savedPropertyId) ?? properties[0];
}

const navigationKey = "passNavigation";

function carryJourneyRequest(previous, agent) {
  if (!previous || !agent) return null;
  const request = { ...previous, agent };
  if (previous.agent === "homes" && agent === "policy") delete request.text;
  return request;
}

function completedEntry(entry) {
  const request = entry.agentRequest && { ...entry.agentRequest };
  if (request) delete request.text;
  return { ...entry, agentRequest: request, maruFlow: null, taskDetail: { completed: true } };
}

function getNavigationEntry(state) {
  const stored = state?.[navigationKey];
  const entry = stored?.step === "guide" ? { ...stored, step: "customer-center" } : stored;
  // 발표 예시 모드는 없앴으므로, 예전 탭에 남은 예시 상태(demoMode)는 복원하지 않는다.
  if (!entry || !availableSteps.has(entry.step)) return null;
  if (entry.taskId && sessionStorage.getItem(`maru:done:${getCurrentUser()?.userId}:${entry.taskId}`)) {
    return completedEntry(entry);
  }
  const managementSection = entry.step === "moving-journey" && { 0: "journey-dashboard", 4: "moving", 5: "move-in" }[entry.journeyView];
  return managementSection ? { ...entry, step: "mypage", section: managementSection, demoMode: false } : { ...entry, demoMode: false };
}

function createInitialNavigation() {
  const hasSession = Boolean(getCurrentUser());
  const storedNavigation = hasSession ? getNavigationEntry(window.history.state) : null;
  if (storedNavigation) {
    const { mapSearchRegion, mapCompareRegions, ...navigation } = storedNavigation;
    if (navigation.journeyImport?.region) navigation.mapSearchRegion = navigation.journeyImport.region;
    if (journeyAgent(navigation.step, navigation.journeyView) && !navigation.taskId &&
        journeyAgent(navigation.step, navigation.journeyView) !== "contract") navigation.taskId = newTaskId();
    return navigation;
  }
  return {
    step: hasSession ? getStoredStep() : "login",
    depth: 0,
    propertyId: getStoredProperty().id,
    journeyView: -1,
  };
}

function App() {
  const [navigation, setNavigation] = useState(createInitialNavigation);
  const navigationRef = useRef(navigation);
  const journeyTransition = useRef(null);
  const [contractChat, setContractChat] = useState(null);
  const page = useRef(null);
  const { step, journeyView, maruFlow, demoMode } = navigation;
  const selectedProperty = properties.find(property => property.id === navigation.propertyId) ?? properties[0];
  const [journeyPlan, setJourneyPlan] = useState(getStoredJourney);
  const journeyPlanRef = useRef(journeyPlan);
  journeyPlanRef.current = journeyPlan;
  const [isJourneyStateHydrated, setIsJourneyStateHydrated] = useState(false);
  const [journeyError, setJourneyError] = useState(null);
  const journeyChoice = useRef(null);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const loadedJourney = useRef(null);
  const [serverJourney, setServerJourney] = useState(null);
  const saveQueue = useRef(Promise.resolve());
  const [demoPlan, setDemoPlan] = useState(getStoredDemoPlan);
  const [authUser, setAuthUser] = useState(getCurrentUser);
  const [toast, setToast] = useState(null);
  const toastSequence = useRef(0);
  const notify = (message) => setToast({ id: ++toastSequence.current, message });

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 2400);
    return () => window.clearTimeout(timer);
  }, [toast]);
  const [recommendingRegion, setRecommendingRegion] = useState(null);

  useEffect(() => {
    let active = true;
    setIsJourneyStateHydrated(false);
    setServerJourney(null);
    setJourneyError(null);
    if (authUser) {
      hydrateRecentRegionState();
      hydrateMoveConditions();
      loadUserState("journey")
        .then((value) => {
          if (!active) return;
          const draft = getPendingJourney(authUser.userId);
          const saved = value?.regions && value?.dates ? value : { area: null, regions: {}, dates: {} };
          loadedJourney.current = draft ?? saved;
          setServerJourney(saved);
          setJourneyPlan(loadedJourney.current);
          if (draft) setJourneyError("save");
          setIsJourneyStateHydrated(true);
        })
        .catch(() => {
          if (active) setJourneyError("load");
        });
    }
    return () => { active = false; };
  }, [authUser, loadAttempt]);

  useEffect(() => {
    const expireSession = () => {
      setAuthUser(null);
      navigate("login", {}, true);
      notify("로그인이 만료되었습니다. 다시 로그인해 주세요.");
    };
    window.addEventListener("housing:session-expired", expireSession);
    return () => window.removeEventListener("housing:session-expired", expireSession);
  }, []);

  useEffect(() => {
    window.history.replaceState({ ...window.history.state, [navigationKey]: navigationRef.current }, "");
    const restoreEntry = event => {
      const entry = getNavigationEntry(event.state);
      if (!entry) return;
      changeJourneyScreen(entry.step, entry.journeyView, () => {
        if (entry.taskDetail?.completed) window.history.replaceState({ ...event.state, [navigationKey]: entry }, "");
        navigationRef.current = entry;
        setNavigation(entry);
      }, true);
    };
    window.addEventListener("popstate", restoreEntry);
    return () => window.removeEventListener("popstate", restoreEntry);
  }, []);

  function navigate(nextStep, changes = {}, replace = false) {
    if (nextStep === "guide") nextStep = "customer-center";
    const current = navigationRef.current;
    const next = {
      ...current,
      ...(!journeySteps.has(nextStep) || nextStep === "moving-journey" && changes.journeyView === -1 ? { agentRequest: null } : {}),
      ...(nextStep !== current.step && {
        maruFlow: journeySteps.has(current.step) && journeySteps.has(nextStep) ? current.maruFlow : null,
        section: null, demoMode: false, journeyImport: null, policyId: null,
        ...(current.maruListingSearch && { maruListingSearch: null, mapSearchRegion: null }),
      }),
      ...changes,
      step: nextStep,
    };
    if ((next.step === "property-map-search" && next.journeyImport) ||
        (current.step === "property-map-search" && current.journeyImport && next.step === "moving-journey")) {
      next.agentRequest = current.agentRequest;
      next.maruFlow = current.maruFlow;
    }
    const nextAgent = next.step === "property-map-search" && next.journeyImport ? "homes" : journeyAgent(nextStep, next.journeyView);
    const currentAgent = current.step === "property-map-search" && current.journeyImport ? "homes" : journeyAgent(current.step, current.journeyView);
    if (["homes", "policy"].includes(nextAgent) && !next.demoMode) {
      const changingView = next.step !== current.step || next.journeyView !== current.journeyView;
      const newSearch = current.taskDetail?.completed && nextAgent === "homes" && changingView &&
        (next.step === "journey-analysis" || next.journeyView === 1);
      if (!changes.taskId && (currentAgent !== nextAgent || !current.taskId || newSearch)) {
        next.taskId = newTaskId();
        next.taskDetail = null;
      }
      if (nextAgent === "policy") next.maruFlow = null;
    } else {
      next.taskId = null;
      next.taskDetail = null;
      if (next.step === "moving-journey") next.maruFlow = null;
    }
    if (Object.keys(next).every(key => Object.is(next[key], current[key]))) return;
    if (!replace) next.depth += 1;
    const state = { ...window.history.state, [navigationKey]: next };
    if (replace) window.history.replaceState(state, "");
    else window.history.pushState(state, "");
    navigationRef.current = next;
    setNavigation(next);
  }

  function setStep(nextStep) {
    navigate(nextStep);
  }

  function goBack(fallback) {
    if (navigationRef.current.depth > 0) window.history.back();
    else fallback();
  }

  function updateMaru(values, replace) {
    const current = navigationRef.current;
    navigate(current.step, { maruFlow: { ...current.maruFlow, ...values } }, replace);
  }


  useEffect(() => {
    window.sessionStorage.setItem("housingActiveStep", step);
  }, [step]);

  useEffect(() => {
    window.sessionStorage.setItem("housingSelectedProperty", selectedProperty.id);
  }, [selectedProperty]);

  useEffect(() => {
    try {
      window.localStorage.setItem(journeyStorageKey, JSON.stringify(journeyPlan));
    } catch {
      // A blocked cache must not prevent a server save.
    }
    if (!authUser || !isJourneyStateHydrated || loadedJourney.current === journeyPlan) return;
    const { userId } = authUser;
    let active = true;
    setJourneyError(null);
    try {
      window.sessionStorage.setItem(pendingJourneyKey, JSON.stringify({ userId, plan: journeyPlan }));
    } catch {
      // The in-memory plan can still be retried.
    }
    // Serialize full-plan writes and skip superseded edits that have not started.
    saveQueue.current = saveQueue.current.then(async () => {
      if (!active || getCurrentUser()?.userId !== userId) return;
      try {
        await saveUserState("journey", journeyPlan);
      } catch {
        if (active) setJourneyError("save");
        return;
      }
      if (!active) return;
      loadedJourney.current = journeyPlan;
      setServerJourney(journeyPlan);
      const changedIds = Object.keys(journeyPlan.policyTaskReceipts || {}).filter(
        id => journeyPlan.policyTaskReceipts[id] !== serverJourney?.policyTaskReceipts?.[id]);
      for (const [region, group] of Object.entries(journeyPlan.regions)) {
        const previous = serverJourney?.regions?.[region]?.homeTaskReceipts || {};
        for (const [id, home] of Object.entries(group.homeTaskReceipts || {})) {
          if (previous[id] !== home) changedIds.push(id);
        }
      }
      for (const taskId of changedIds) taskMemory({ action: "confirm", taskId })
        .catch(() => notify("저장 결과는 다음 조회에서 다시 확인해요."));
      try {
        window.sessionStorage.removeItem(pendingJourneyKey);
      } catch {
        // Storage may be unavailable.
      }
    });
    return () => { active = false; };
  }, [authUser, isJourneyStateHydrated, journeyPlan]);

  useEffect(() => {
    try {
      window.sessionStorage.setItem(demoStorageKey, JSON.stringify(demoPlan));
    } catch {
      // Keep the demo available in memory if browser storage is unavailable.
    }
  }, [demoPlan]);

  function changeJourneyScreen(nextStep, view, commit, restoring = false) {
    if (journeyTransition.current) journeyTransition.current(journeyAgent(nextStep, view), commit, restoring);
    else commit();
  }

  function enterJourneyScreen(nextStep, changes, restorePlan) {
    changeJourneyScreen(nextStep, changes.journeyView, () => {
      restorePlan?.();
      navigate(nextStep, changes);
      window.scrollTo(0, 0);
    });
  }

  const openJourney = (view = -1) => {
    if ([0, 4, 5].includes(view)) {
      navigate("mypage", { section: { 0: "journey-dashboard", 4: "moving", 5: "move-in" }[view] });
      window.scrollTo(0, 0);
      return;
    }
    const current = navigationRef.current;
    const previous = current.step === "mypage" && !current.demoMode
      ? readSavedJourney()?.agentRequest
      : current.agentRequest;
    const agent = journeyAgent("moving-journey", view);
    enterJourneyScreen("moving-journey", { journeyView: view, agentRequest: carryJourneyRequest(previous, agent), demoMode: view !== -1 && Boolean(navigationRef.current.demoMode) });
  };

  const resumeKey = authUser && `maru:last-journey:${authUser.userId}`;
  function readSavedJourney() {
    try {
      return resumeKey ? JSON.parse(sessionStorage.getItem(resumeKey)) : null;
    } catch {
      return null;
    }
  }
  useEffect(() => {
    if (!resumeKey || demoMode || !journeyAgent(step, journeyView)) return;
    sessionStorage.setItem(resumeKey, JSON.stringify({ step, journeyView, maruFlow, documentPoint: navigation.documentPoint, agentRequest: navigation.agentRequest, taskId: navigation.taskId, taskDetail: navigation.taskDetail }));
  }, [resumeKey, demoMode, step, journeyView, maruFlow, navigation.agentRequest, navigation.documentPoint, navigation.taskId, navigation.taskDetail]);

  const taskHomeGroup = journeyPlan.area && journeyPlan.regions?.[journeyPlan.area.city + " " + journeyPlan.area.name];
  const activeHome = taskHomeGroup?.homes?.find(h => h.id === taskHomeGroup.selectedId);
  const taskKind = journeyAgent(step, journeyView);
  // 저장을 확인한 작업의 원문만 비운다. 정책에 이어 쓸 예산·제외 조건은 구조화된 값으로 남긴다.
  useEffect(() => {
    const forget = ({ detail: id }) => {
      sessionStorage.setItem(`maru:done:${authUser?.userId}:${id}`, "1");
      const saved = readSavedJourney();
      if (saved?.taskId === id) sessionStorage.setItem(resumeKey, JSON.stringify(completedEntry(saved)));
      const current = navigationRef.current;
      if (current.taskId === id && !current.taskDetail?.completed) navigate(current.step, completedEntry(current), true);
    };
    window.addEventListener("maru:task-completed", forget);
    return () => window.removeEventListener("maru:task-completed", forget);
  }, [resumeKey]);

  function checkpointTask(entry, detail) {
    const kind = journeyAgent(entry.step, entry.journeyView);
    if (!authUser || !isJourneyStateHydrated || !entry.taskId || entry.demoMode || !["homes", "policy"].includes(kind) || detail.completed) return;
    const point = {
      kind, view: entry.step === "journey-analysis" ? -1 : entry.journeyView,
      label: detail.label || entry.agentRequest?.text || activeHome?.title || (kind === "homes" ? "매물 찾기" : "정책 분석"),
      agentRequest: entry.agentRequest, maruFlow: kind === "homes" ? entry.maruFlow : null,
      homeId: kind === "policy" ? activeHome?.id : null, pickedId: detail.pickedId,
      area: journeyPlan.area || null,
      batch: detail.batch || null, labels: [...new Set([activeHome?.title, ...(detail.policyLabels || []), ...(detail.batch?.homes || []).map(h => h.title),
        ...(kind === "homes" && entry.journeyView === 2 ? (taskHomeGroup?.homes || []).map(h => h.title) : [])].filter(Boolean))],
      started: !!detail.started, policies: detail.policies || {}, questions: detail.questions || {},
    };
    taskMemory({ action: "checkpoint", taskId: entry.taskId, point })
      .catch(() => { if (navigationRef.current.taskId === entry.taskId) notify("총괄에 재개 지점을 저장하지 못했어요."); });
  }
  useEffect(() => {
    checkpointTask(navigation, navigation.taskDetail || {});
  }, [authUser, isJourneyStateHydrated, navigation.taskId, navigation.taskDetail, navigation.agentRequest,
      demoMode, taskKind, step, journeyView, maruFlow, activeHome?.id, activeHome?.title, taskHomeGroup?.homes]);

  function updateTaskDetail(changes, { beforeLeaving = false, passive = false } = {}) {
    const current = navigationRef.current;
    if (current.demoMode || current.taskId !== navigation.taskId || current.step !== navigation.step ||
        current.journeyView !== navigation.journeyView || (passive && current.taskDetail?.completed)) return null;
    const previous = current.taskDetail?.completed ? {} : current.taskDetail || {};
    const patch = typeof changes === "function" ? changes(previous) : changes;
    // A집 저장 확인이 늦게 도착해도 B집의 비교 선택을 완료 처리하지 않는다.
    // 작업 영수증만 분리하고 검색부터 이어진 workflowId는 그대로 유지한다.
    const submittedHome = taskHomeGroup?.homeTaskReceipts?.[current.taskId];
    const changedHome = submittedHome && patch?.pickedId && patch.pickedId !== submittedHome;
    const fresh = !current.taskId || current.taskDetail?.completed || changedHome;
    const taskId = fresh ? newTaskId() : current.taskId;
    navigate(current.step, { taskId, taskDetail: { ...(fresh ? {} : previous), ...patch } }, true);
    if (beforeLeaving) checkpointTask(navigationRef.current, navigationRef.current.taskDetail);
    return taskId;
  }

  async function resumeTask(id, signal) {
    const { point } = await taskMemory({ action: "resume", taskId: id }, { signal });
    if (signal?.aborted) return;
    let restorePlan;
    if (point.area) {
      const key = point.area.city + " " + point.area.name;
      const plan = journeyPlanRef.current;
      const group = plan.regions?.[key];
      if (point.kind === "homes" && point.view === 2 && !group)
        throw new Error("비교하던 지역이 목록에 없어요. 매물 찾기에서 지역을 다시 선택해 주세요.");
      if (point.kind === "policy" && point.homeId && !group?.homes.some(h => h.id === point.homeId))
        throw new Error("이 작업에서 분석하던 매물이 비교 목록에 없어요. 매물을 확인해 주세요.");
      const restoreSelection = point.kind === "policy" && point.homeId && group.selectedId !== point.homeId;
      if (group && (plan.area?.city !== point.area.city || plan.area?.name !== point.area.name || restoreSelection)) {
        restorePlan = () => setJourneyPlan(current => ({ ...current, area: current.area?.city === point.area.city &&
          current.area?.name === point.area.name ? current.area : point.area,
          regions: restoreSelection ? { ...current.regions, [key]: { ...current.regions[key], selectedId: point.homeId } } : current.regions }));
      }
    } else if (point.kind === "policy" && point.homeId && point.homeId !== activeHome?.id) {
      throw new Error("분석하던 매물을 다시 선택한 뒤 이어가 주세요.");
    }
    enterJourneyScreen(point.view === -1 ? "journey-analysis" : "moving-journey", {
      journeyView: point.view, taskId: id, taskDetail: { ...point, policyLabels: point.kind === "policy" ? point.labels : [] },
      agentRequest: point.agentRequest, maruFlow: point.maruFlow,
    }, restorePlan);
  }

  const resumeJourney = () => {
    if (authUser && !isJourneyStateHydrated) {
      if (!journeyError) notify("저장한 이사계획을 불러오고 있어요. 잠시 후 다시 눌러 주세요.");
      return;
    }
    const current = navigationRef.current;
    if (journeySteps.has(current.step) || (!sessionStorage.getItem(resumeKey) && !journeyPlan.area && !current.maruFlow?.started)) return openJourney(-1);
    journeyChoice.current?.showModal();
  };

  const continueSavedJourney = async () => {
    journeyChoice.current?.close();
    const saved = readSavedJourney();
    if (saved && journeyAgent(saved.step, saved.journeyView)) {
      if (saved.taskId && !saved.taskDetail?.completed) {
        try { await resumeTask(saved.taskId); }
        catch (error) {
          if (error.code === "TASK_NOT_PENDING") {
            openJourney(-1);
            notify("진행 중인 작업이 없어요. 매물명이나 정책을 입력해 저장한 기록을 확인해 주세요.");
          } else notify(error.message || "재개 지점을 확인하지 못했어요.");
        }
        return;
      }
      enterJourneyScreen(saved.step, { journeyView: saved.journeyView, maruFlow: saved.maruFlow, documentPoint: saved.documentPoint, agentRequest: saved.agentRequest, taskId: saved.taskId, taskDetail: saved.taskDetail });
    } else openJourney(journeyPlan.area ? 2 : -1);
  };

  const startJourneyAnalysis = (useDemo = false) => {
    enterJourneyScreen("journey-analysis", { demoMode: useDemo === true, maruFlow: { started: true } });
  };

  const openJourneyAgent = (agent, agentRequest = null, taskId = null) => {
    if (agent === "moving" || agent === "move-in") {
      openJourney(agent === "moving" ? 4 : 5);
      return;
    }
    const task = taskId ? { taskId, taskDetail: null } : {};
    const previous = navigationRef.current.agentRequest;
    if (!agentRequest && agent === "homes" && !navigationRef.current.demoMode) {
      agentRequest = { agent, searchMode: "choose", text: "동네·매물 찾기", region: previous?.region, rent_manwon: previous?.rent_manwon, deposit_manwon: previous?.deposit_manwon };
    } else if (!agentRequest && activeAgent) agentRequest = carryJourneyRequest(previous, agent);
    if (agent === "homes") {
      const current = navigationRef.current;
      if (agentRequest && !agentRequest.workflowId && !current.demoMode) {
        agentRequest = { ...agentRequest, workflowId: newTaskId() };
      }
      if (!agentRequest && current.step === "journey-analysis") return;
      if (!agentRequest && current.step === "moving-journey" && [1, 2].includes(current.journeyView)) return;
      enterJourneyScreen("journey-analysis", { ...task, demoMode: Boolean(current.demoMode), agentRequest, maruFlow: { ...(agentRequest ? {} : current.maruFlow), started: true } });
    } else if (agent === "policy" || agent === "contract") {
      enterJourneyScreen("moving-journey", { ...task, journeyView: agent === "policy" ? 6 : 3, documentPoint: null, agentRequest });
    }
  };

  const areaFromMaruSearch = (conditions) => {
    const at = [conditions.latitude, conditions.longitude];
    return {
      city: conditions.city,
      name: conditions.neighborhood,
      ...(at.every(Number.isFinite) && { at }),
      conditions: conditions.summary,
      preferences: conditions.preferences,
      criteria: {
        lease: conditions.lease, building: conditions.building, room: conditions.room,
        budget: conditions.budgetManwon, deposit: conditions.depositManwon,
        monthlyCostLimitWon: conditions.monthlyCostLimitWon,
      },
      maruSearch: conditions,
    };
  };

  // area.listings: 마루 생활권 화면에서 사용자가 고른 매물([{ listing, note }]). 있으면 그 매물을 집 비교에 담는다.
  const saveJourneyArea = ({ listings: chosen, maruSearch, ...selection }) => {
    const area = maruSearch ? areaFromMaruSearch(maruSearch) : selection;
    if (navigationRef.current.demoMode) setDemoPlan(plan => ({ ...plan, area }));
    else {
      setJourneyPlan(plan => ({ ...plan, area }));
      const region = area.city + " " + area.name;
      if (!maruSearch) {
        if (chosen?.length) recommendHomes(area, chosen);
        else if (!journeyPlan.regions[region]?.homes?.length) recommendHomes(area);
      }
    }
    openJourney(1);
  };

  // 마루 동네 찾기 → 집 비교하기: 저장한 동네 매물 중 마루 조건에 맞는 곳을 골라 집 비교에 담는다.
  // 매물 검색 지도와 같은 매물 데이터를 쓰고, 가까운 지하철역도 함께 찾아 넣는다.
  // chosen이 있으면(사용자가 직접 고른 매물) 그 매물을 기존 비교 목록 뒤에 더한다.
  const recommendHomes = async (area, chosen = null) => {
    const location = areaLocation(area);
    if (!location && !chosen) return;
    const region = area.city + " " + area.name;
    setRecommendingRegion(region);
    try {
      let picks = chosen;
      if (!picks) {
        if (area.maruSearch) {
          const result = await loadMaruListingResults(location, area.maruSearch);
          picks = result.listings.slice(0, RECOMMEND_COUNT).map(listing => ({ listing,
            note: listing.sourceKind === "RENTAL_TRANSACTION" ? "마루 추천 · 최근 실거래 사례"
              : listing.rankedBy === "lifestyle" ? "마루 추천 · 예시 매물 생활환경 " + listing.maruRank + "위"
                : "마루 추천 · 예시 매물" }));
        } else {
          picks = pickRecommendedListings(await loadListings(location), area.criteria);
        }
      }
      const subwayOnly = FACILITY_TYPES.filter(type => type.key === "subway");
      const withTimeout = promise => Promise.race([promise, new Promise(resolve => window.setTimeout(() => resolve([]), 8000))]);
      const homes = await Promise.all(picks.map(async ({ listing, note }) => {
        const facilities = Number.isFinite(listing.lat) && Number.isFinite(listing.lng)
          ? await withTimeout(fetchNearbyFacilities(listing, subwayOnly).catch(() => [])) : [];
        return { ...listingToHome(listing, facilities), source: note };
      }));
      const freshOf = existing => homes.filter(home => !existing.some(item => item.id === home.id));
      if (chosen) {
        const existing = journeyPlanRef.current.regions[region]?.homes ?? [];
        const skipped = existing.length + freshOf(existing).length - MAX_JOURNEY_HOMES;
        if (skipped > 0) notify(`집 비교는 최대 ${MAX_JOURNEY_HOMES}곳이라 ${skipped}곳은 담지 못했어요.`);
      }
      setJourneyPlan(plan => {
        const group = plan.regions[region] ?? { homes: [], progress: {} };
        if (!homes.length) return plan;
        if (chosen) {
          const merged = [...group.homes, ...freshOf(group.homes)].slice(0, MAX_JOURNEY_HOMES);
          return { ...plan, regions: { ...plan.regions, [region]: { ...group, homes: merged } } };
        }
        // 기다리는 사이 사용자가 직접 담았다면 덮어쓰지 않는다.
        if (group.homes.length) return plan;
        return { ...plan, regions: { ...plan.regions, [region]: { ...group, homes } } };
      });
    } catch {
      notify("마루 추천 매물을 불러오지 못했어요. 매물 추가로 직접 담아 주세요.");
    } finally {
      setRecommendingRegion(null);
    }
  };

  // 집 비교하기 → 매물 검색: 이사계획 동네로 검색해 두고, 고른 매물을 집 비교에 담아 돌아온다.
  const MAX_JOURNEY_HOMES = 3;
  const openJourneyImport = () => {
    const area = journeyPlan.area;
    if (!area) return;
    const region = area.city + " " + area.name;
    const homes = journeyPlan.regions[region]?.homes ?? [];
    navigate("property-map-search", {
      mapSearchRegion: region, mapCompareRegions: [],
      // 마루 조건이 저장된 동네는 최근 실거래 사례를 우선 조회한다.
      ...(area.maruSearch && { maruListingSearch: area.maruSearch }),
      journeyImport: { region, regionLabel: region, slots: MAX_JOURNEY_HOMES - homes.length },
    });
    window.scrollTo(0, 0);
  };

  const importRankedHomes = (search, homes) => {
    if (!homes.length) return;
    if (!isJourneyStateHydrated) {
      notify("저장한 이사계획을 확인한 뒤 다시 담아 주세요.");
      return;
    }
    const area = areaFromMaruSearch(search);
    const region = area.city + " " + area.name;
    const existingGroup = journeyPlan.regions[region] ?? { homes: [], progress: {} };
    if (mergeRankedHomes(existingGroup, homes, MAX_JOURNEY_HOMES).skipped) {
      notify("기존 관심 매물은 유지했어요. 추가하려면 비교 목록에서 자리를 비워 주세요.");
    }
    setJourneyPlan(plan => {
      const group = plan.regions[region] ?? { homes: [], progress: {} };
      return { ...plan, area, regions: { ...plan.regions,
        [region]: mergeRankedHomes(group, homes, MAX_JOURNEY_HOMES).group,
      } };
    });
    openJourney(2);
  };

  const importToJourney = (newHomes, mapArea) => {
    if (!newHomes.length) return;
    if (!isJourneyStateHydrated) {
      notify("저장한 이사계획을 확인한 뒤 다시 담아 주세요.");
      return;
    }
    const { journeyImport, maruListingSearch } = navigationRef.current;
    const currentArea = journeyPlan.area;
    let area = currentArea;
    if (journeyImport?.fromMaru && maruListingSearch) {
      area = areaFromMaruSearch(maruListingSearch);
    } else if (mapArea && (mapArea.city !== currentArea?.city || mapArea.name !== currentArea?.name)) {
      const { lat, lng } = newHomes[0];
      area = { ...mapArea, ...(Number.isFinite(lat) && Number.isFinite(lng) && { at: [lat, lng] }) };
    }
    const region = journeyImport?.region ?? (mapArea && mapArea.city + " " + mapArea.name);
    if (!area || region !== area.city + " " + area.name) {
      notify("이사계획의 동네가 바뀌었어요. 집 비교에서 지도를 다시 열어 주세요.");
      return;
    }
    const group = journeyPlan.regions[region] ?? { homes: [], progress: {} };
    const fresh = newHomes.filter(home => !group.homes.some(existing => existing.id === home.id));
    const slots = MAX_JOURNEY_HOMES - group.homes.length;
    if (fresh.length > slots) {
      notify(slots ? `${region}에는 ${slots}곳만 더 담을 수 있어요.` : `${region} 집 비교에 이미 3곳이 있어요. 먼저 한 곳을 빼 주세요.`);
      return;
    }
    const homes = [...group.homes, ...fresh];
    setJourneyPlan(plan => ({ ...plan, area, regions: { ...plan.regions, [region]: { ...group, homes } } }));
    if (!fresh.length) notify("이미 담은 집이에요. 비교 목록을 열었어요.");
    openJourney(2);
  };

  // 집 비교에 담긴 매물마다 마루에서 고른 생활선호(편의점·공원 등)의 가장 가까운 곳을 찾아 둔다.
  // 매물 검색에서 담아 좌표가 있는 매물만 찾고, 선호가 바뀌면(lifestyleFor가 다르면) 다시 찾는다.
  const lifestyleRequestsRef = useRef(new Set());
  useEffect(() => {
    if (!isJourneyStateHydrated) return;
    const area = journeyPlan.area;
    const forKey = preferencesKey(area?.preferences);
    if (!area || !forKey) return;
    const region = area.city + " " + area.name;
    const types = lifestyleTypes(area.preferences);
    const pending = (journeyPlan.regions[region]?.homes ?? []).filter(home =>
      home.sourceKind !== "RENTAL_TRANSACTION" && Number.isFinite(home.lat) && Number.isFinite(home.lng) && home.lifestyleFor !== forKey
      && !lifestyleRequestsRef.current.has(region + "|" + home.id + "|" + forKey));
    for (const home of pending) {
      const requestKey = region + "|" + home.id + "|" + forKey;
      lifestyleRequestsRef.current.add(requestKey);
      const timeout = new Promise(resolve => window.setTimeout(() => resolve(null), 10000));
      Promise.race([fetchNearbyFacilities(home, types).catch(() => null), timeout]).then(results => {
        lifestyleRequestsRef.current.delete(requestKey);
        setJourneyPlan(plan => {
          const group = plan.regions[region];
          if (!group?.homes.some(item => item.id === home.id)) return plan;
          const lifestyle = results ? lifestyleFromFacilities(results) : [];
          const homes = group.homes.map(item => item.id === home.id ? { ...item, lifestyle, lifestyleFor: forKey } : item);
          return { ...plan, regions: { ...plan.regions, [region]: { ...group, homes } } };
        });
      });
    }
  }, [isJourneyStateHydrated, journeyPlan]);

  const openPropertyDetail = (property) => {
    navigate("property-detail", { propertyId: property.id, section: null });
  };

  // 정책 페이지에서 같은 정책 알림을 다시 눌러도 상세가 열리도록 누를 때마다 요청을 구분합니다.
  const openFromNotification = (step, changes = {}) => {
    navigate(step, changes.policyId ? { ...changes, policyRequest: Date.now() } : changes);
  };

  const openRegionComparison = (regions) => {
    navigate("property-map-search", { mapCompareRegions: regions });
  };

  const openRegionSearch = (region) => {
    navigate("property-map-search", { mapSearchRegion: region, mapCompareRegions: [] });
  };

  // 브라우저 캐시는 이전 사용자 것일 수 있으니 비우고, 기본정보 입력 여부는 서버에 저장된 이사 조건으로 판단합니다.
  const resetUserCache = (nextUserId) => {
    clearUserLocalData(nextUserId);
    setIsJourneyStateHydrated(false);
    setJourneyPlan(getStoredJourney());
  };

  const completeAuth = async (user, isNewAccount = false) => {
    resetUserCache(user.userId);
    setAuthUser(user);
    window.sessionStorage.setItem("housingUserProfile", JSON.stringify({ name: user.nickname, email: user.email, income: "" }));
    const hasConditions = !isNewAccount && await hydrateMoveConditions();
    if (hasConditions) markOnboardingDone();
    navigate(hasConditions ? "landing" : "onboarding", {}, true);
  };

  const logout = () => {
    if ((journeyError === "save" || getPendingJourney(authUser?.userId)) &&
        !window.confirm("아직 저장되지 않은 이사계획이 있어요. 변경 내용을 버리고 로그아웃할까요?")) return;
    if (resumeKey) sessionStorage.removeItem(resumeKey);
    logoutAccount();
    resetUserCache();
    setAuthUser(null);
    notify("로그아웃했습니다.");
    navigate("login", {}, true);
  };

  // Previewing a new area must not replace the active plan until the user imports a home.
  const openMaruListingSearch = (conditions) => {
    const region = [conditions.city, conditions.neighborhood].join(" ");
    const toCompare = !navigationRef.current.demoMode;
    let journeyImport = null;
    if (toCompare) {
      const saved = journeyPlanRef.current.regions[region]?.homes?.length ?? 0;
      journeyImport = { region, regionLabel: region, slots: MAX_JOURNEY_HOMES - saved, fromMaru: true };
    }
    navigate("property-map-search", {
      mapSearchRegion: region,
      mapCompareRegions: [],
      maruListingSearch: conditions,
      ...(journeyImport && { journeyImport }),
    });
    window.scrollTo(0, 0);
  };

  const isAuthPage = step === "login" || step === "signup";
  const isOnboardingLayout = step === "onboarding" || step === "conditions-edit";
  const isStandalonePage = isAuthPage || isOnboardingLayout;
  const journeyHome = step === "moving-journey" && journeyView === -1;
  const activeAgent = journeyAgent(step, journeyView);
  const waitingForPlan = authUser && !isJourneyStateHydrated &&
    (step === "mypage" || step === "moving-journey" || step === "journey-analysis");
  const headerStep = journeySteps.has(step) ? "moving-journey"
    : step === "community-qna" ? "customer-center"
    : ["property-compare", "property-detail", "property-recommendations"].includes(step) ? "property-map-search"
    : step;

  return (
    <div className="housing-app">
      <dialog ref={journeyChoice} aria-labelledby="journey-choice-title">
        <h2 id="journey-choice-title">이사 여정을 어떻게 시작할까요?</h2>
        <p>진행하던 여정을 이어가거나, 첫 화면에서 원하는 일을 다시 선택할 수 있어요.</p>
        <button type="button" onClick={continueSavedJourney}>이어서 진행하기</button>
        <button type="button" onClick={() => {
          journeyChoice.current?.close();
          navigate("moving-journey", { journeyView: -1, demoMode: false, maruFlow: null });
          window.scrollTo(0, 0);
        }}>새로 시작하기</button>
        <button type="button" onClick={() => journeyChoice.current?.close()}>취소</button>
      </dialog>
      {!isStandalonePage && <Header activeStep={headerStep} onOpenJourney={resumeJourney} onNavigate={setStep} onOpenScreen={openFromNotification} onNotify={notify} user={authUser} onLogout={logout} />}
      <main ref={page} className={pageLayout(step).container}>
        <Suspense fallback={<PageSkeleton navigation={navigation} />}>
        {waitingForPlan && (journeyError ? <p role="status">저장한 이사계획을 확인한 후 편집할 수 있어요.</p>
          : step !== "mypage" && <PageSkeleton navigation={navigation} label="이사계획을 불러오고 있어요." />)}
        {!waitingForPlan && (journeyHome || activeAgent) && <JourneyWelcome activeAgent={activeAgent} onContractChat={setContractChat}
          contractExclusions={activeAgent === "contract" ? navigation.agentRequest?.excluded_topics : null}
          currentTaskId={navigation.taskId} regions={journeyPlan.regions} demo={demoMode} onResumeTask={resumeTask} onSelectAgent={openJourneyAgent} onOpenChatHome={() => openJourney(-1)} page={page} transitionRef={journeyTransition} />}
        {step === "landing" && (
          <LandingPage properties={properties} onStartAnalysis={resumeJourney} hasJourney={Boolean(isJourneyStateHydrated && journeyPlan.area)}
            onNavigate={setStep} onPropertyDetail={openPropertyDetail} onOpenRegionSearch={openRegionSearch} />
        )}
        {isAuthPage && <AuthPage mode={step} onModeChange={setStep} onComplete={completeAuth} />}
        {step === "onboarding" && <OnboardingPage onComplete={() => navigate("landing", {}, true)} onNotify={notify} />}
        {step === "conditions-edit" && <OnboardingPage editStep={navigation.editStep} onExit={() => goBack(() => navigate("mypage", { section: "conditions" }, true))} onNotify={notify} />}
        {step === "custom-analysis" && <AiRecommendationPage
          flow={maruFlow} onFlowChange={updateMaru} onBack={() => goBack(() => setStep("property-map-search"))}
          onFindListings={openMaruListingSearch}
        />}
        {!waitingForPlan && step === "moving-journey" && !journeyHome && (
          <MovingJourneyPage
            contractChat={activeAgent === "contract" && !demoMode ? contractChat : null}
            view={[0, 4, 5].includes(journeyView) ? 1 : journeyView}
            onMyPage={() => navigate("mypage", { section: "dashboard" })}
            onViewChange={openJourney}
            taskId={navigation.taskId} taskDetail={navigation.taskDetail} onTaskDetail={updateTaskDetail}
            documentPoint={navigation.documentPoint} onDocumentPoint={point => {
              if (journeyAgent(navigationRef.current.step, navigationRef.current.journeyView) === "contract") navigate("moving-journey", { documentPoint: point }, true);
            }}
            agentRequest={navigation.agentRequest?.agent === activeAgent ? navigation.agentRequest : null}
            onBack={() => goBack(() => openJourney(-1))}
            demo={Boolean(demoMode)}
            onImportListings={openJourneyImport}
            recommendingRegion={demoMode ? null : recommendingRegion}
            renderRankedListings={search => {
              const region = [search.city, search.neighborhood].filter(Boolean).join(" ");
              return <PropertyMapSearchPage key={search.regionCode ?? region} journeyRanked initialListingSearch={search}
                initialChosenIds={journeyPlan.regions[region]?.homes?.map(home => home.id)}
                journeyImport={{ regionLabel: region, slots: MAX_JOURNEY_HOMES }}
                onImportToJourney={homes => importRankedHomes(search, homes)} />;
            }}
            onSearchWorkRegion={region => openJourneyAgent("homes", {
              ...navigation.agentRequest, agent: "homes", region, searchMode: "direct", text: region + " 근무 지역 기준 매물 찾기",
            }, newTaskId())}
            onRecommendHomes={demoMode ? undefined : () => journeyPlan.area && recommendHomes(journeyPlan.area)}
            onExitDemo={() => openJourney(-1)}
            plan={demoMode ? demoPlan : journeyPlan}
            policySavePending={serverJourney !== journeyPlan}
            onUpdate={demoMode ? setDemoPlan : setJourneyPlan}
            onMaru={() => startJourneyAnalysis(Boolean(demoMode))}
            onSupport={() => openJourney(6)}
            onDocuments={() => setStep("journey-documents")}
          />
        )}
        {!waitingForPlan && step === "journey-analysis" && (wantsDirectListings(navigation.agentRequest) && !demoMode ?
          <DirectListingSearch key={navigation.taskId} request={navigation.agentRequest} onRoute={(id, next) => openJourneyAgent(id, next, id === "homes" ? navigation.taskId : newTaskId())} onSelect={listing => {
            const parts = listing.location.split(/\s+/);
            const area = {city: parts.shift(), name: parts.join(" ")};
            const region = area.city + " " + area.name;
            const homes = journeyPlan.regions[region]?.homes ?? [];
            if (!isJourneyStateHydrated || (homes.length >= MAX_JOURNEY_HOMES && !homes.some(h => h.id === listing.id))) {
              notify("집 비교에 담을 수 있는지 확인해 주세요."); return;
            }
            const home = listingToHome(listing);
            setJourneyPlan(plan => {
              const group = plan.regions[region] ?? {homes: [], progress: {}};
              return {...plan, area, regions: {...plan.regions, [region]: {...group, selectedId: home.id, homes: group.homes.some(h => h.id === home.id) ? group.homes : [...group.homes, home]}}};
            });
            openJourney(2);
          }} /> : <AiRecommendationPage
            flow={maruFlow} onFlowChange={updateMaru}
            agentRequest={navigation.agentRequest?.agent === "homes" ? navigation.agentRequest : null}
            onBack={() => goBack(() => openJourney(-1))}
            demoScenario={demoMode ? demoScenario : undefined}
            onSaveNeighborhood={saveJourneyArea} onFindListings={openMaruListingSearch} startInConversation={Boolean(demoMode)}
          />
        )}
        {step === "journey-support" && (
          <>
            <button className="back" type="button" onClick={() => openJourney(1)}>맞춤 주거 탐색</button>
            <SupportPage onDocuments={() => setStep("journey-documents")} />
            <button className="back" type="button" onClick={() => openJourney(3)}>안전한 계약으로 이동</button>
          </>
        )}
        {step === "journey-documents" && (
          <>
            <button className="back" type="button" onClick={() => openJourney(3)}>이사 여정 계약·보증 확인</button>
            <DocumentsPage onNotify={notify} onPolicies={() => setStep("support")} />
          </>
        )}
        {["property-map-search", "property-recommendations", "property-compare"].includes(step) && <PropertyMapSearchPage initialSearchRegion={navigation.mapSearchRegion ?? ""} initialCompareRegions={navigation.mapCompareRegions ?? []}
          initialListingSearch={navigation.maruListingSearch} journeyImport={navigation.journeyImport ?? null} onImportToJourney={importToJourney}
          onCancelJourneyImport={() => goBack(() => openJourney(2))} />}
        {step === "property-detail" && <PropertyDetailPage property={selectedProperty} activeCategoryId={navigation.section ?? "overview"} onCategoryChange={section => navigate(step, { section })} onBack={() => goBack(() => setStep("property-map-search"))} onNext={() => setStep("support")} />}
        {step === "support" && <SupportPage initialPolicyId={navigation.policyId ?? ""} policyRequest={navigation.policyRequest} onDocuments={() => setStep("documents")} />}
        {step === "documents" && <DocumentsPage onNotify={notify} onPolicies={() => setStep("support")} />}
        {step === "contracts" && <ContractsPage onNavigate={setStep} />}
        {step === "notifications" && <NotificationsPage />}
        {step === "mypage" && !(waitingForPlan && journeyError) && <MyPageGate waiting={waitingForPlan}
          confirmedSchedules={serverJourney?.schedules ?? []}
          journeyPlan={journeyPlan} authUser={authUser} onOpenJourney={openJourney} onUpdateJourney={setJourneyPlan}
          journeyPanel={(view, slots) => <MovingJourneyPage embedded view={view} {...slots} plan={journeyPlan} policySavePending={serverJourney !== journeyPlan} onUpdate={setJourneyPlan}
            onViewChange={openJourney} onBack={() => navigate("mypage", { section: "dashboard" })}
            onMaru={() => startJourneyAnalysis(false)} onSupport={() => openJourney(6)}
            onDocuments={() => setStep("journey-documents")} onMyPage={() => navigate("mypage", { section: "dashboard" })} />}
          active={navigation.section ?? "dashboard"} onSectionChange={section => navigate(step, { section })}
          onNavigate={setStep} onOpenPolicy={policyId => navigate("support", { policyId })} onCompareRegions={openRegionComparison} onOpenRegionSearch={openRegionSearch}
          onEditCondition={stepId => navigate("conditions-edit", { editStep: stepId })} onNotify={notify}
        />}
        {step === "customer-center" && <CustomerCenterPage onNavigate={setStep} onNotify={notify} />}
        {step === "community-qna" && <CommunityQnaPage onNavigate={setStep} onNotify={notify} />}
        </Suspense>
      </main>
      {authUser && journeyError ? <div className="toast" role="alert">
        {journeyError === "load" ? "이사계획을 불러오지 못했어요." : "이사계획의 변경 내용이 서버에 저장되지 않았어요."}{" "}
        <button type="button" onClick={() => journeyError === "load" ? setLoadAttempt(n => n + 1) : setJourneyPlan(plan => ({ ...plan }))}>
          {journeyError === "load" ? "다시 불러오기" : "다시 저장"}
        </button>
      </div> : toast && <div key={toast.id} className="toast" role="status">{toast.message}</div>}
    </div>
  );
}

export default App;
