import React, { useEffect, useEffectEvent, useImperativeHandle, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { FiArrowRight, FiArrowUp, FiChevronRight, FiFileText, FiLayers, FiMapPin, FiMessageCircle, FiX } from "react-icons/fi";
import maruImage from "../../assets/maru-beaver.png";
import { apiRequest, getServerSession } from "../../utils/apiClient.js";
import "./JourneyWelcome.css";

const agents = [
  { id: "homes", title: "동네·매물 찾기", description: "통근과 예산에 맞는 집을 찾아요.", icon: FiMapPin,
    matches: /동네|근무지|통근|출퇴근|원룸|(?:매물|집|주거지)(?:[을를도만]|부터|먼저|좀|\s)*(?:찾|추천|비교|검색|보여|보기)|^(?:매물|집|주거지)[.!?\s]*$/ },
  { id: "policy", title: "주거지원 정책", description: "내 조건에 맞는 공고를 살펴봐요.", icon: FiLayers,
    matches: /정책|공고|지원|보조금|지원금/ },
  { id: "contract", title: "계약서 검토", description: "계약서에서 확인할 조항을 짚어요.", icon: FiFileText,
    matches: /계약|서류|등기|특약|업로드|OCR/i },
];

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

function RequestForm({ onSend, label, placeholder, pending = false, clearOnSend = false, descriptionId }) {
  const [text, setText] = useState("");
  function submit(event) {
    event.preventDefault();
    if (!text.trim() || pending) return;
    onSend(text.trim());
    if (clearOnSend) setText("");
  }
  return <form className="agent-request" onSubmit={submit}>
    <FiMessageCircle className="agent-request-icon" aria-hidden="true" />
    <input aria-label={label} aria-describedby={descriptionId} value={text} maxLength={500} readOnly={pending}
      onChange={event => setText(event.target.value)} placeholder={placeholder} />
    <button type="submit" aria-label="요청 보내기" disabled={pending || !text.trim()}><FiArrowUp aria-hidden="true" /></button>
  </form>;
}

export default function JourneyWelcome({ activeAgent, onSelectAgent, onOpenChatHome, page, transitionRef }) {
  const dialog = useRef(null);
  const thread = useRef(null);
  const launcher = useRef(null);
  const chatFlight = useRef(null);
  const [handoff, setHandoff] = useState(null);
  const [arrival, setArrival] = useState(null);
  const [history, setHistory] = useState([]);
  const messageId = useRef(0);
  const [isOpen, setIsOpen] = useState(false);
  const [homeHint, setHomeHint] = useState("");
  const homeRequest = useRef(null);
  const [pendingChoice, setPendingChoice] = useState(null);
  const [routing, setRouting] = useState(false);
  const home = !activeAgent;
  const folding = Boolean(handoff && handoff.from === activeAgent);

  useEffect(() => {
    if (isOpen && thread.current) thread.current.scrollTop = thread.current.scrollHeight;
  }, [history, isOpen]);

  function finishNavigation(to, commit, animateArrival = true) {
    dialog.current?.close();
    setIsOpen(false);
    setHomeHint("");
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

  function selectAgent(id, request = null) {
    if (folding) return;
    cancelHomeRequest();
    if (id === activeAgent) dialog.current?.close();
    else onSelectAgent(id, request);
  }

  async function routeHome(text) {
    if (homeRequest.current || folding) return;
    const token = getServerSession()?.token;
    if (!token) {
      setHomeHint("로그인한 뒤 요청을 보내 주세요.");
      return;
    }
    if (pendingChoice && text !== pendingChoice.text) {
      const combined = pendingChoice.text + "\n" + text;
      if (combined.length > 500) {
        setHomeHint("기존 조건을 유지하려면 아래 카드를 선택하거나 요청을 500자 이내로 다시 입력해 주세요.");
        return;
      }
      text = combined;
    }
    const request = new AbortController();
    homeRequest.current = request;
    setRouting(true);
    setHomeHint("마루가 어떤 화면에서 도와드릴지 확인하고 있어요.");
    try {
      const route = await apiRequest("/api/my/maru/journey/route", {
        method: "POST", body: JSON.stringify({ message: text }), signal: request.signal,
      });
      if (request.signal.aborted || token !== getServerSession()?.token) return;
      const target = agents.find(agent => agent.id === route?.agent);
      if (!target && route?.agent !== "clarify") throw new Error("Invalid journey route");
      const reply = target ? `${target.title} 화면에서 이어갈 수 있어요.`
        : "어떤 일을 먼저 할까요? 원하는 작업을 말하거나 아래 카드를 골라 주세요.";
      const message = { id: ++messageId.current, text, reply, options: target ? [target] : agents };
      setHistory(previous => [...previous.slice(-11), message]);
      if (target) { setPendingChoice(null); selectAgent(target.id, { ...route, text }); }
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
    const command = text.replace(/\s+/g, "").replace(/[.!?]+$/, "");
    if (/^(?:마루(?:와|의)?|처음|첫|메인|새)*(?:채팅|대화)(?:창|방|페이지|화면)?(?:으로|로|에)?(?:다시)?(?:돌아가|이동|열어|보내|시작|가)(?:기|줘|해줘|주세요|자)?$/.test(command)
      || /^(?:마루와)?(?:첫|새|메인)?(?:채팅|대화)(?:창|방|페이지|화면)?$/.test(command)) {
      dialog.current?.close();
      onOpenChatHome();
      return;
    }
    const matches = agents.filter(agent => agent.matches.test(text));
    const options = matches.length && !/말고|빼고|제외|아니/.test(text) ? matches : agents;
    const target = options.length === 1 ? options[0] : null;
    const reply = target ? `${target.title} 화면에서 이어갈 수 있어요.`
      : "어떤 일을 먼저 할까요? 아래에서 원하는 작업을 골라 주세요.";
    const message = { id: ++messageId.current, text, reply, options: target ? [target] : options };
    setHistory(previous => [...previous.slice(-11), message]);
  }

  const screen = home ? (
    <section className="agent-home" aria-labelledby="agent-home-title">
      <div className="agent-home-inner">
        <header className="agent-greeting">
          <img src={maruImage} alt="비버 마루" />
          <h1 id="agent-home-title">이사 준비, 무엇부터 도와드릴까요?</h1>
          <p id="agent-route-notice">보내기를 누르면 입력한 문장을 OpenAI로 보내 담당 에이전트를 찾아요.</p>
        </header>
        <RequestForm onSend={routeHome} pending={routing} descriptionId="agent-route-notice" label="마루에게 요청하기" placeholder="마루에게 물어보세요" />
        {homeHint && <p className="agent-hint" role="status">{homeHint}</p>}
        <div className="agent-home-navigation"><h2>에이전트로 시작하기</h2>
          <AgentCards onSelect={id => { selectAgent(id, pendingChoice && { ...pendingChoice, agent: id }); setPendingChoice(null); }} />
        </div>
      </div>
    </section>
  ) : (
    <div className="agent-switcher" data-agent={activeAgent} data-arrival={arrival === activeAgent ? activeAgent : undefined}>
      <AgentCards compact activeAgent={activeAgent} onSelect={selectAgent} />
    </div>
  );

  const chatDock = <>
    <button type="button" ref={launcher} className="agent-launcher" aria-haspopup="dialog" aria-expanded={isOpen}
      data-arrival={(!home && arrival === activeAgent) || undefined} inert={folding}
      onClick={() => { dialog.current.showModal(); setIsOpen(true); }}>
      <img key={activeAgent} src={maruImage} alt="" /><span>마루와 대화</span>
    </button>
    {!home && <dialog className="agent-dialog" ref={dialog} aria-labelledby="agent-chat-title" data-folding={folding || undefined}
      onClose={() => {
        setIsOpen(false);
        if (!handoff?.restoring) setHandoff(null);
      }}>
      <header>
        <img src={maruImage} alt="" /><div><h2 id="agent-chat-title">마루</h2><small>이사 여정 도우미</small></div>
        <button type="button" aria-label="마루 대화 닫기" onClick={() => dialog.current.close()}><FiX aria-hidden="true" /></button>
      </header>
      <div className="agent-thread" ref={thread} role="log" aria-label="마루와 나눈 대화">
        <p className="agent-reply">동네와 매물, 주거지원 정책, 계약서 중 어떤 걸 도와드릴까요?</p>
        {history.map(({ id, text, reply, options }) => <React.Fragment key={id}>
          <p className="agent-question">{text}</p><div className="agent-reply"><p>{reply}</p>
            {options.map(option => <button className="agent-action" type="button" key={option.id} onClick={() => selectAgent(option.id)}>
              {option.title}<FiArrowRight aria-hidden="true" />
            </button>)}
          </div>
        </React.Fragment>)}
      </div>
      <RequestForm onSend={send} clearOnSend label="마루 대화 입력" placeholder="이어서 물어보세요" />
    </dialog>}
  </>;
  return <>
    {screen}
    {(activeAgent === "policy" || activeAgent === "contract" || folding) && createPortal(chatDock, document.body)}
  </>;
}
