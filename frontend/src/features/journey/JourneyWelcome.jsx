import React, { useEffect, useEffectEvent, useImperativeHandle, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { FiArrowRight, FiArrowUp, FiChevronRight, FiFileText, FiLayers, FiMapPin, FiMessageCircle, FiX } from "react-icons/fi";
import maruImage from "../../assets/maru-beaver.png";
import { getServerSession } from "../../utils/apiClient.js";
import SavedLeaseReply from "../contracts/SavedLeaseReply";
import { documentQuestion, leaseQuestion } from "../contracts/savedLeaseAnalysis";
import { routeJourney } from "./journeyOfferClient";
import { taskMemory, newTaskId } from "./taskMemory";
import PendingConversations from "./PendingConversations";
import "./JourneyWelcome.css";

const agents = [
  { id: "homes", title: "동네·매물 찾기", description: "통근과 예산에 맞는 집을 찾아요.", icon: FiMapPin,
    matches: /동네|근무지|통근|출퇴근|원룸|(?:매물|집|주거지)(?:[을를도만]|부터|먼저|좀|\s)*(?:찾|추천|비교|검색|보여|보기)|^(?:매물|집|주거지)[.!?\s]*$/ },
  { id: "policy", title: "주거지원 정책", description: "내 조건에 맞는 공고를 살펴봐요.", icon: FiLayers,
    matches: /정책|공고|지원|보조금|지원금/ },
  { id: "contract", title: "계약서 검토", description: "계약서에서 확인할 조항을 짚어요.", icon: FiFileText,
    matches: /계약|서류|등기|특약|업로드|OCR/i },
];

const checklistDestinations = [
  { id: "moving", title: "이사 준비 체크리스트" },
  { id: "move-in", title: "입주 후 체크리스트" },
];
const destinations = [...agents, ...checklistDestinations];

function AgentCards({ activeAgent, onSelect, compact = false }) {
  return <nav className={`agent-cards${compact ? " is-compact" : ""}`} aria-label="이사 여정 에이전트">
    {agents.map(({ id, title, description, icon: Icon }) => {
      const current = id === activeAgent;
      return <button key={id} type="button" aria-current={current ? "page" : undefined} onClick={() => onSelect(id)}>
        <span className="agent-card-icon"><Icon aria-hidden="true" /></span>
        <strong>{title}</strong>
        {!compact && <small>{description}</small>}
        {current ? <span className="agent-current">이용 중</span> : <FiChevronRight className="agent-card-arrow" aria-hidden="true" />}
      </button>;
    })}
  </nav>;
}

function RequestForm({ onSend, label, placeholder, pending = false, clearOnSend = false, descriptionId, inputRef }) {
  const [text, setText] = useState("");
  function submit(event) {
    event.preventDefault();
    if (!text.trim() || pending) return;
    onSend(text.trim());
    if (clearOnSend) setText("");
  }
  return <form className="agent-request" onSubmit={submit}>
    <FiMessageCircle className="agent-request-icon" aria-hidden="true" />
    <input ref={inputRef} aria-label={label} aria-describedby={descriptionId} value={text} maxLength={500} readOnly={pending}
      onChange={event => setText(event.target.value)} placeholder={placeholder} />
    <button type="submit" aria-label="요청 보내기" disabled={pending || !text.trim()}><FiArrowUp aria-hidden="true" /></button>
  </form>;
}

export default function JourneyWelcome({ activeAgent, currentTaskId, regions, onResumeTask, onSelectAgent, onOpenChatHome, page, transitionRef, demo, onContractChat, contractExclusions }) {
  const dialog = useRef(null);
  const thread = useRef(null);
  const launcher = useRef(null);
  const chatFlight = useRef(null);
  const [handoff, setHandoff] = useState(null);
  const [arrival, setArrival] = useState(null);
  const [history, setHistory] = useState([]);
  const messageId = useRef(0);
  const [isOpen, setIsOpen] = useState(false);
  const contract = activeAgent === "contract" && !demo;
  const contractThread = useRef(null);
  const reportSlot = useRef(null);
  const riskSlot = useRef(null);
  const progressSlot = useRef(null);
  const [firstReport, setFirstReport] = useState("progress");
  const [question, setQuestion] = useState(null);
  const selectedLease = useRef(null);
  const [homeHint, setHomeHint] = useState("");
  const homeRequest = useRef(null);
  const homeInput = useRef(null);
  const [chooseHomeSearch, setChooseHomeSearch] = useState(false);
  const [pendingChoice, setPendingChoice] = useState(null);
  const [recall, setRecall] = useState(null);
  const [routing, setRouting] = useState(false);
  const home = !activeAgent;
  const folding = Boolean(handoff && handoff.from === activeAgent);
  useEffect(() => {
    const forget = ({ detail }) => setHistory(messages => messages.filter(message => message.taskId !== detail));
    window.addEventListener("maru:task-completed", forget);
    return () => window.removeEventListener("maru:task-completed", forget);
  }, []);

  function showChat(first) {
    if (!dialog.current || folding) return;
    setQuestion(null);
    if (first) setFirstReport(first);
    if (!dialog.current.open) dialog.current.showModal();
    setIsOpen(true);
    if (thread.current && contract) thread.current.scrollTop = 0;
  }

  useLayoutEffect(() => {
    if (!question) return;
    if (question.agent !== activeAgent || demo) {
      setQuestion(null);
      return;
    }
    if (home && !dialog.current?.open) dialog.current?.showModal();
    if (thread.current) thread.current.scrollTop = 0;
  }, [question, activeAgent, home, demo]);

  // 서류의 본문은 대화 이력이나 navigation에 복사하지 않고, 현재 화면에서만 포털로 표시한다.
  useLayoutEffect(() => {
    const host = contractThread.current;
    if (!contract || !host || !onContractChat) return;
    onContractChat({
      summary: reportSlot.current, risk: riskSlot.current, progress: progressSlot.current, isOpen,
      show: first => { if (host.isConnected) showChat(first); },
      close: () => { if (host.isConnected) dialog.current?.close(); },
    });
    return () => onContractChat(null);
  }, [contract, isOpen, folding, onContractChat]);

  useEffect(() => {
    if (dialog.current?.open && thread.current) thread.current.scrollTop = thread.current.scrollHeight;
  }, [history]);
  useEffect(() => {
    if (isOpen && thread.current) thread.current.scrollTop = contract ? 0 : thread.current.scrollHeight;
  }, [isOpen, contract]);

  function finishNavigation(to, commit, animateArrival = true) {
    dialog.current?.close();
    setQuestion(null);
    setIsOpen(false);
    setHomeHint("");
    setRecall(null);
    setHandoff(null);
    setArrival(animateArrival ? to : null);
    commit();
  }

  useLayoutEffect(() => {
    if (activeAgent === "homes") chatFlight.current?.arrived?.();
  }, [activeAgent]);

  useEffect(() => () => chatFlight.current?.cancel(), []);
  useEffect(() => () => homeRequest.current?.abort(), []);

  function cancelHomeRequest() {
    if (!homeRequest.current) return;
    homeRequest.current.abort();
    homeRequest.current = null;
    setRouting(false);
  }

  function foldIntoChat(commit) {
    const sheet = page.current;
    setHandoff(null);
    const flight = {};
    chatFlight.current = flight;
    sheet.dataset.chatFold = "from";
    if (dialog.current?.open) sheet.dataset.chatFoldDialog = "";
    const clear = () => {
      if (chatFlight.current !== flight) return;
      delete sheet.dataset.chatFold;
      delete sheet.dataset.chatFoldDialog;
      chatFlight.current = null;
    };
    const transition = document.startViewTransition(async () => {
      if (chatFlight.current !== flight) return;
      sheet.dataset.chatFold = "to";
      // Wait for the real panel, including its first lazy mount, before the new snapshot.
      await new Promise(resolve => {
        const timeout = window.setTimeout(() => {
          transition.skipTransition();
          resolve();
        }, 1800);
        flight.arrived = () => { window.clearTimeout(timeout); resolve(); };
        finishNavigation("homes", commit, false);
      });
    });
    flight.cancel = () => {
      transition.skipTransition();
      flight.arrived?.();
      clear();
    };
    transition.finished.then(clear, clear);
  }

  useImperativeHandle(transitionRef, () => (to, commit, restoring) => {
    cancelHomeRequest();
    if (chatFlight.current) {
      if (to === "homes" && !restoring) return;
      chatFlight.current.cancel();
    }
    if (to && to !== activeAgent && window.matchMedia("(prefers-reduced-motion: no-preference)").matches) {
      if (to === "homes") {
        if (document.startViewTransition && page.current) foldIntoChat(commit);
        else finishNavigation(to, commit);
      } else setHandoff({ from: activeAgent, to, commit, restoring });
    } else {
      finishNavigation(to, commit);
    }
  });

  const finishFold = useEffectEvent(() => {
    if (handoff) finishNavigation(handoff.to, handoff.commit);
  });

  useLayoutEffect(() => {
    if (!handoff) return;
    if (handoff.from !== activeAgent) {
      setHandoff(null);
      return;
    }
    const sheet = page.current;
    const dock = launcher.current;
    if (!sheet || !dock) {
      finishFold();
      return;
    }
    sheet.dataset.agentFolding = "true";
    sheet.inert = true;
    const end = dock.getBoundingClientRect();
    for (const surface of dialog.current?.open ? [sheet, dialog.current] : [sheet]) {
      const start = surface.getBoundingClientRect();
      if (surface === sheet) {
        sheet.style.setProperty("--fold-depth", Math.max(900, start.height * 3) + "px");
      }
      surface.style.setProperty("--dock-x", (end.left + end.width / 2 - start.left - start.width / 2) + "px");
      surface.style.setProperty("--dock-y", (end.top + end.height / 2 - start.top - start.height / 2) + "px");
    }
    const flight = sheet.getAnimations?.().find(animation => animation.animationName === "maru-fold-to-dock");
    let current = true;
    const finish = () => { if (current) finishFold(); };
    if (flight) flight.finished.then(finish, finish);
    else finish();
    return () => {
      current = false;
      delete sheet.dataset.agentFolding;
      sheet.inert = false;
      sheet.style.removeProperty("--dock-x");
      sheet.style.removeProperty("--dock-y");
      sheet.style.removeProperty("--fold-depth");
    };
  }, [handoff, activeAgent, page]);

  function selectAgent(id, request = null, linkedMessage = null) {
    if (folding) return;
    cancelHomeRequest();
    if (id === activeAgent && !request) dialog.current?.close();
    else {
      const taskId = !demo && ["homes", "policy"].includes(id) ? newTaskId() : null;
      if (linkedMessage != null) setHistory(messages => messages.map(message =>
        message.id === linkedMessage ? { ...message, taskId } : message));
      onSelectAgent(id, request, taskId);
    }
  }

  function startHomeSearch(mode) {
    const draft = homeInput.current?.value.trim();
    setChooseHomeSearch(false);
    if (draft) {
      routeHome(draft, mode);
      return;
    }
    const text = mode === "direct" ? "지역과 예산으로 매물 찾아줘" : "통근 기준으로 동네 찾아줘";
    selectAgent("homes", { agent: "homes", text, searchMode: mode });
  }

  async function routeHome(text, mode = null) {
    setChooseHomeSearch(false);
    if (homeRequest.current || folding) return;
    const token = getServerSession()?.token;
    if (!token) {
      setHomeHint("로그인한 뒤 요청을 보내 주세요.");
      return;
    }
    const request = new AbortController();
    homeRequest.current = request;
    setRecall(null);
    setRouting(true);
    setHomeHint("마루가 어떤 화면에서 도와드릴지 확인하고 있어요.");
    try {
      if (!demo && !mode) {
        const result = await taskMemory({ action: "lookup", query: text }, { signal: request.signal });
        if (request.signal.aborted || token !== getServerSession()?.token) return;
        if (result.pending?.length || result.saved?.length) {
          setRecall(result);
          setHomeHint(result.pending?.length ? "진행 중이던 작업이 있어요. 이어서 할까요?" : "마이페이지에 저장한 기록이에요.");
          return;
        }
      }
      if (home && pendingChoice && text !== pendingChoice.text) {
        text = pendingChoice.text + "\n" + text;
        if (text.length > 500) {
          setHomeHint("기존 조건을 유지하려면 아래 카드를 선택하거나 요청을 500자 이내로 다시 입력해 주세요.");
          return;
        }
      }
      if (!home && demo) {
        suggest(text);
        setHomeHint("");
        return;
      }
      const route = await routeJourney(text, request.signal);
      if (request.signal.aborted || token !== getServerSession()?.token) return;
      const target = destinations.find(agent => agent.id === (mode ? "homes" : route?.agent));
      if (!target && route?.agent !== "clarify") throw new Error("Invalid journey route");
      const reply = target ? `${target.title} 화면에서 이어갈 수 있어요.`
        : "어떤 일을 먼저 할까요? 원하는 작업을 말하거나 아래 카드를 골라 주세요.";
      const interpreted = mode ? { ...route, agent: "homes", searchMode: mode, text } : { ...route, text };
      const message = { id: ++messageId.current, taskId: currentTaskId, text, reply, request: interpreted, options: target ? [target] : agents };
      setHistory(previous => [...previous.slice(-11), message]);
      if (!home) { setHomeHint(""); return; }
      if (target) { setPendingChoice(null); selectAgent(target.id, interpreted, message.id); }
      else { setPendingChoice({ ...route, text }); setHomeHint(reply); }
    } catch (error) {
      if (request.signal.aborted) return;
      if (error.status === 401 || error.status === 403) setHomeHint("로그인을 확인한 뒤 다시 보내 주세요.");
      else if (error.status === 429) setHomeHint("요청이 많아요. 잠시 후 다시 보내 주세요.");
      else setHomeHint("지금은 마루가 요청을 확인할 수 없어요. 다시 보내거나 아래 카드를 선택해 주세요.");
    } finally {
      if (homeRequest.current === request && !request.signal.aborted) {
        homeRequest.current = null;
        setRouting(false);
      }
    }
  }

  function send(text) {
    const saved = !demo && (contract || home
      ? documentQuestion(text, question, contractExclusions ?? [], contract)
      : leaseQuestion(text, question, contractExclusions ?? []));
    if (saved) {
      if (contract && saved.view === "files") setFirstReport("files");
      if (!saved.followUp) selectedLease.current = null;
      setHomeHint("");
      setRecall(null);
      setQuestion({ ...saved, id: ++messageId.current, agent: activeAgent });
      return;
    }
    setQuestion(null);
    if (home) return routeHome(text);
    const command = text.replace(/\s+/g, "").replace(/[.!?]+$/, "");
    if (contract && /^(?:현재|내|지금)?(?:계약서?)?(?:서류)?(?:준비율|준비현황|준비상태|체크현황)(?:을|를|이|가)?(?:보여줘|알려줘|확인|어때|얼마야)?$/.test(command)) {
      showChat("progress");
      return;
    }
    if (contract && /^(?:계약서|서류)?(?:위험분석|분석|요약|분류)결과(?:를)?(?:보여줘|알려줘|확인)?$/.test(command)) {
      const risk = riskSlot.current?.childElementCount > 0;
      const summary = reportSlot.current?.childElementCount > 0;
      showChat(command.includes("분류") ? "files" : command.includes("위험") && risk ? "risk"
        : summary ? "summary" : risk ? "risk" : "files");
      return;
    }
    if (/^(?:마루(?:와|의)?|처음|첫|메인|새)*(?:채팅|대화)(?:창|방|페이지|화면)?(?:으로|로|에)?(?:다시)?(?:돌아가|이동|열어|보내|시작|가)(?:기|줘|해줘|주세요|자)?$/.test(command)
      || /^(?:마루와)?(?:첫|새|메인)?(?:채팅|대화)(?:창|방|페이지|화면)?$/.test(command)) {
      dialog.current?.close();
      onOpenChatHome();
      return;
    }
    routeHome(text);
  }

  function suggest(text) {
    const matches = agents.filter(agent => agent.matches.test(text));
    const options = matches.length && !/말고|빼고|제외|아니/.test(text) ? matches : agents;
    const target = options.length === 1 ? options[0] : null;
    const reply = target ? `${target.title} 화면에서 이어갈 수 있어요.`
      : "어떤 일을 먼저 할까요? 아래에서 원하는 작업을 골라 주세요.";
    const message = { id: ++messageId.current, taskId: currentTaskId, text, reply, options: target ? [target] : options };
    setHistory(previous => [...previous.slice(-11), message]);
  }

  async function resume(id) {
    if (homeRequest.current || folding) return;
    const request = new AbortController();
    homeRequest.current = request;
    setRouting(true);
    setPendingChoice(null);
    try { await onResumeTask(id, request.signal); }
    catch (error) {
      if (!request.signal.aborted) {
        setHomeHint(error.message || "작업을 다시 불러오지 못했어요.");
        if (error.status === 409) {
          setRecall(null);
          window.dispatchEvent(new Event("maru:refresh-pending"));
        }
      }
    } finally {
      if (homeRequest.current === request) { homeRequest.current = null; setRouting(false); }
    }
  }

  function taskLabel(item) {
    if (item.kind !== "policy" || !item.homeId) return item.label;
    const groups = item.region ? [regions?.[item.region]] : Object.values(regions || {});
    const home = groups.flatMap(group => group?.homes || []).find(h => h.id === item.homeId);
    const title = home?.title || [item.region, "매물 정보 없음"].filter(Boolean).join(" ");
    return title === item.label ? title : `${title} · ${item.label}`;
  }
  const memoryOptions = recall && <section className="agent-recall" aria-label="이전 작업 확인">
    {recall.pending.map(item => <div key={item.id}><small>{item.kind === "policy" ? "정책 분석" : "매물 찾기"}</small>{" "}
      <button className="agent-action" type="button" disabled={routing}
      onClick={() => resume(item.id)}>{taskLabel(item)} 이어서 하기</button></div>)}
    {recall.pending.length > 0 && recall.saved.length > 0 && <strong>마이페이지에 저장된 항목</strong>}
    {recall.saved.map(item => <p key={JSON.stringify([item.kind, item.region, item.id, item.homeId])}><strong>{item.title}</strong>{" · "}
      {item.kind === "homes" ? [item.region, item.deposit != null && `보증금 ${item.deposit}만원`,
        item.rent != null && `월세 ${item.rent}만원`].filter(Boolean).join(" · ") : item.home || "저장한 정책"}</p>)}
    <button type="button" disabled={routing} onClick={() => { setRecall(null); setHomeHint(""); }}>닫기</button>
  </section>;
  const screen = home ? (
    <section className={`agent-home${demo ? "" : " has-conversation-drawer"}`} aria-labelledby="agent-home-title">
      {!demo && <PendingConversations taskLabel={taskLabel} onResume={resume} busy={routing || folding} />}
      <div className="agent-home-inner">
        <div className="agent-home-chat">
        <header className="agent-greeting">
          <img src={maruImage} alt="비버 마루" />
          <h1 id="agent-home-title">이사 준비, 무엇부터 도와드릴까요?</h1>
          <p id="agent-route-notice">원하는 일을 말하거나, 전에 보던 매물·정책 이름을 입력해 주세요.</p>
        </header>
        <RequestForm inputRef={homeInput} onSend={send} pending={routing} descriptionId="agent-route-notice" label="마루에게 요청하기" placeholder="마루에게 물어보세요" />
        {homeHint && <p className="agent-hint" role="status">{homeHint}</p>}
        {memoryOptions}
        </div>
        <div className="agent-home-navigation"><h2>에이전트로 시작하기</h2>
          {chooseHomeSearch && !pendingChoice && !demo ? <div className="agent-cards" aria-label="동네·매물 찾기 방식">
            <button onClick={() => startHomeSearch("direct")}><strong>지역·예산으로 매물 찾기</strong><small>저장한 주거 조건으로 실거래를 찾아요.</small></button>
            <button onClick={() => startHomeSearch("commute")}><strong>통근 기준으로 동네 찾기</strong><small>근무지와 이동 시간을 입력해요.</small></button>
            <button onClick={() => setChooseHomeSearch(false)}>다른 작업 선택</button>
          </div> : <AgentCards onSelect={id => {
            if (id === "homes" && !pendingChoice && !demo) { setChooseHomeSearch(true); return; }
            selectAgent(id, pendingChoice && { ...pendingChoice, agent: id }, pendingChoice ? messageId.current : null);
            setPendingChoice(null); setChooseHomeSearch(false);
          }} />}
        </div>
      </div>
    </section>
  ) : (
    <div className="agent-switcher" data-agent={activeAgent} data-arrival={arrival === activeAgent ? activeAgent : undefined}>
      <AgentCards compact activeAgent={activeAgent} onSelect={selectAgent} />
    </div>
  );

  const chatDock = <>
    {!home && <button type="button" ref={launcher} className="agent-launcher" aria-haspopup="dialog" aria-expanded={isOpen}
      data-arrival={(!home && arrival === activeAgent) || undefined} inert={folding}
      onClick={() => showChat()}>
      <img key={activeAgent} src={maruImage} alt="" /><span>마루와 대화</span>
    </button>}
    <dialog className="agent-dialog" ref={dialog} aria-labelledby="agent-chat-title" data-contract={contract || question ? true : undefined} data-folding={folding || undefined}
      onClose={() => {
        setQuestion(null);
        selectedLease.current = null;
        setIsOpen(false);
        if (!handoff?.restoring) setHandoff(null);
      }}>
      <header>
        <img src={maruImage} alt="" /><div><h2 id="agent-chat-title">마루</h2><small>이사 여정 도우미</small></div>
        <button type="button" aria-label="마루 대화 닫기" onClick={() => dialog.current.close()}><FiX aria-hidden="true" /></button>
      </header>
      <div className="agent-thread" ref={thread} role="log" aria-label="마루와 나눈 대화">
        {question && <SavedLeaseReply key={question.id} question={question} selectedFile={selectedLease}
          onBack={contract ? () => showChat("progress") : null} />}
        {contract ? <div className="contract-thread" ref={contractThread} data-first={firstReport} hidden={Boolean(question)}>
          <div ref={reportSlot} data-part="summary" />
          <div ref={riskSlot} data-part="risk" />
          <div ref={progressSlot} data-part="progress" />
        </div> : !question && <p className="agent-reply">동네와 매물, 주거지원 정책, 계약서 중 어떤 걸 도와드릴까요?</p>}
        {!question && history.map(({ id, text, reply, options, request }) => <React.Fragment key={id}>
          <p className="agent-question">{text}</p><div className="agent-reply"><p>{reply}</p>
            {options.map(option => <button className="agent-action" type="button" key={option.id} onClick={() => selectAgent(option.id, request ? { ...request, agent: option.id } : null, id)}>
              {option.title}<FiArrowRight aria-hidden="true" />
            </button>)}
          </div>
        </React.Fragment>)}
      </div>
      {homeHint && <p role="status">{homeHint}</p>}
      {memoryOptions}
      <RequestForm onSend={send} pending={routing} clearOnSend label="마루 대화 입력" placeholder="이어서 물어보세요" />
    </dialog>
  </>;
  return <>
    {screen}
    {(activeAgent === "policy" || activeAgent === "contract" || folding || (home && question)) && createPortal(chatDock, document.body)}
  </>;
}
