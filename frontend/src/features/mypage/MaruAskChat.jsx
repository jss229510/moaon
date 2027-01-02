// 마루 홈의 "마루에게 물어보기" 대화창입니다.
// 대화는 저장하지 않아 화면을 벗어나면 지워집니다. 일정은 사용자가 "추가"를 눌러야 캘린더에 들어갑니다.
import React, { useEffect, useRef, useState } from "react";
import { FaArrowRight, FaArrowUp, FaCalendarAlt, FaCheck, FaExternalLinkAlt } from "react-icons/fa";
import maruImage from "../../assets/maru-beaver.png";
import { formatScheduleDate, formatScheduleTime, newScheduleId, scheduleEnd } from "./ScheduleCalendarModal";
import { askMaru, formatWait, isSameSchedule, loadMaruUsage, looksLikeMoveDay, maruAskErrorMessage, MAX_QUESTION } from "./maruAskClient";
import "../../styles/maru-ask.css";

const suggestions = ["내 정보로 정책 추천해 줘", "전입신고는 언제 해야 해요?", "월세 지원은 어떻게 신청해요?", "계약 전에 뭘 확인해야 해요?"];

function ScheduleProposal({ entry, schedules, onAdd, onEdit }) {
  const added = schedules.some(item => item.id === entry.id);
  const past = scheduleEnd(entry) < new Date().toLocaleDateString("sv-SE");
  const duplicate = !added && schedules.some(item => isSameSchedule(item, entry));
  return <div className="maru-ask-schedule">
    <span className="maru-ask-schedule-icon" aria-hidden="true"><FaCalendarAlt /></span>
    <div>
      <strong>{entry.title}</strong>
      <p>{formatScheduleDate(entry)} · {formatScheduleTime(entry)}</p>
      {entry.memo && <p>{entry.memo}</p>}
      {past && <p className="maru-ask-note">이미 지난 날짜예요. 날짜가 맞는지 확인해 주세요.</p>}
      {looksLikeMoveDay(entry) && <p className="maru-ask-note">일반 일정으로 추가돼요. 입주 예정일은 캘린더에서 정해 주세요.</p>}
    </div>
    {added ? <span className="maru-ask-added"><FaCheck aria-hidden="true" />추가됨
      <button type="button" className="maru-ask-text my-btn-own" onClick={() => onEdit(entry)}>수정</button></span>
      : duplicate ? <span className="maru-ask-added">이미 있는 일정</span>
        : <button type="button" className="maru-ask-add my-btn-own" aria-label={`${entry.title} 일정 추가`} onClick={() => onAdd(entry)}>추가</button>}
  </div>;
}

function PolicyPicks({ picks, onOpenPolicy, onOpenConditions }) {
  return <div className="maru-ask-policies">
    {picks.basis.length > 0 && <p className="maru-ask-basis"><b>추천에 쓴 내 정보</b> {picks.basis.join(" · ")}</p>}
    {picks.items.length > 0 && <ul>{picks.items.map(item => <li key={item.id}>
      <strong>{item.title}</strong>
      {item.checks.map(check => <p key={check}>{check}</p>)}
      <div className="maru-ask-policy-actions">
        <button type="button" className="maru-ask-link my-btn-own" aria-label={`${item.title} 주거지원 정책 보기`} onClick={() => onOpenPolicy(item.id)}>주거지원 정책 보기<FaArrowRight aria-hidden="true" /></button>
        {item.url && <a href={item.url} target="_blank" rel="noopener noreferrer" aria-label={`${item.title} 원문 보기, 새 창`}>원문 보기<FaExternalLinkAlt aria-hidden="true" /></a>}
      </div>
    </li>)}</ul>}
    {picks.missing.length > 0 && <p className="maru-ask-basis">{picks.missing.join(", ")} 정보를 입력하면 더 잘 골라 드려요.{" "}
      <button type="button" className="maru-ask-text my-btn-own" onClick={onOpenConditions}>내 이사 조건 입력</button></p>}
  </div>;
}

export default function MaruAskChat({ schedules, onAddSchedule, onEditSchedule, onOpenTab, onNavigate, onOpenPolicy }) {
  const [messages, setMessages] = useState([]);
  const [draft, setDraft] = useState("");
  const [pending, setPending] = useState("");
  const [error, setError] = useState("");
  const [usage, setUsage] = useState(null);
  const thread = useRef(null);
  const input = useRef(null);
  const request = useRef(null);
  const messageId = useRef(0);

  useEffect(() => {
    const first = new AbortController();
    // 횟수를 못 불러와도 질문은 할 수 있습니다. 실제 제한은 서버가 지킵니다.
    loadMaruUsage(first.signal).then(setUsage, () => {});
    return () => { first.abort(); request.current?.abort(); };
  }, []);
  // 제한 시간이 끝나면 새로고침하지 않아도 다시 질문할 수 있게 합니다.
  useEffect(() => {
    if (!usage?.resetInSeconds) return;
    const timer = setTimeout(() => {
      setError("");
      setUsage(current => ({ ...current, remaining: current.limit, resetInSeconds: 0 }));
    }, usage.resetInSeconds * 1000);
    return () => clearTimeout(timer);
  }, [usage]);
  // 추천처럼 긴 답변도 처음부터 읽을 수 있게 마지막 질문을 맨 위에 맞춥니다.
  useEffect(() => {
    const box = thread.current;
    const question = box && [...box.querySelectorAll(".maru-ask-mine")].at(-1);
    if (question) box.scrollTop += question.getBoundingClientRect().top - box.getBoundingClientRect().top - 12;
  }, [messages, pending]);

  const exhausted = usage?.remaining === 0;
  const send = async text => {
    const message = text.trim();
    if (!message || pending || exhausted) return;
    const current = new AbortController();
    request.current = current;
    setPending(message);
    setDraft("");
    setError("");
    try {
      const { usage: next, ...answer } = await askMaru({ message, history: messages, newId: newScheduleId, signal: current.signal });
      if (current.signal.aborted) return;
      setMessages(list => [...list, { id: ++messageId.current, role: "user", text: message },
        { id: ++messageId.current, role: "maru", text: answer.reply, schedules: answer.schedules, link: answer.link, policies: answer.policies }]);
      setUsage(next);
    } catch (failure) {
      if (current.signal.aborted) return;
      setDraft(message);
      setError(maruAskErrorMessage(failure));
      if (failure.code === "ASSISTANT_LIMIT") loadMaruUsage(current.signal).then(setUsage, () => {});
    } finally {
      if (!current.signal.aborted) setPending("");
    }
  };
  const links = {
    property: ["매물 검색 열기", () => onNavigate("property-map-search")],
    policy: ["주거지원 정책 보기", () => onNavigate("support")],
    contract: ["서류 검토 열기", () => onNavigate("documents")],
    checklist: ["이사 체크리스트 열기", () => onOpenTab("moving")],
  };

  return <section className="maru-ask" aria-labelledby="maru-ask-title">
    <header>
      <img src={maruImage} alt="" />
      <div>
        <h3 id="maru-ask-title">마루에게 물어보기</h3>
        <p>궁금한 점을 묻거나, “15일 오후 2시에 이삿짐 견적 있어”처럼 일정을 말해 보세요.</p>
      </div>
      {usage && <span className="maru-ask-usage">남은 질문 <b>{usage.remaining}</b>/{usage.limit}</span>}
    </header>
    {(messages.length > 0 || pending) && <div className="maru-ask-thread" ref={thread} role="log" aria-label="마루와 나눈 대화" tabIndex={0}>
      {messages.map(item => item.role === "user" ? <p className="maru-ask-mine" key={item.id}>{item.text}</p>
        : <div className="maru-ask-reply" key={item.id}>
          <p>{item.text}</p>
          {item.policies && <PolicyPicks picks={item.policies} onOpenPolicy={onOpenPolicy} onOpenConditions={() => onOpenTab("conditions")} />}
          {item.schedules.map(entry => <ScheduleProposal key={entry.id} entry={entry} schedules={schedules} onAdd={onAddSchedule} onEdit={onEditSchedule} />)}
          {/* 추천한 정책이 있으면 카드마다 그 정책을 여는 버튼이 있어 목록으로 가는 버튼은 숨깁니다. */}
          {links[item.link] && !item.policies?.items.length && <button type="button" className="maru-ask-link my-btn-own" onClick={links[item.link][1]}>{links[item.link][0]}<FaArrowRight aria-hidden="true" /></button>}
        </div>)}
      {pending && <><p className="maru-ask-mine">{pending}</p>
        <p className="maru-ask-reply maru-ask-thinking" role="status"><span>마루가 답을 쓰고 있어요</span><i /><i /><i /></p></>}
    </div>}
    {!messages.length && !pending && !exhausted && <div className="maru-ask-suggestions" aria-label="추천 질문">
      {suggestions.map(text => <button type="button" className="my-btn-own" key={text} onClick={() => send(text)}>{text}</button>)}
    </div>}
    {(error || exhausted) && <p className="maru-ask-error" role="alert">
      {exhausted ? `질문 ${usage.limit}개를 모두 사용했어요. ${formatWait(usage.resetInSeconds)}에 다시 물어볼 수 있어요.` : error}</p>}
    <form onSubmit={event => { event.preventDefault(); send(draft); input.current?.focus(); }}>
      <input ref={input} value={draft} maxLength={MAX_QUESTION} disabled={exhausted} onChange={event => setDraft(event.target.value)}
        aria-label="마루에게 보낼 질문" placeholder={exhausted ? "잠시 후 다시 물어봐 주세요" : "마루에게 물어보세요"} autoComplete="off" />
      <button type="submit" className="my-btn-own" aria-label="보내기" disabled={!draft.trim() || Boolean(pending) || exhausted}><FaArrowUp aria-hidden="true" /></button>
    </form>
    <p className="maru-ask-foot">질문은 답변을 만들기 위해 OpenAI로 전송돼요. 정책 추천에 쓰는 내 정보는 서비스 안에서만 비교하고 전송하지 않아요. 전화번호·주민등록번호 같은 개인정보는 적지 마세요. 답변은 틀릴 수 있으니 중요한 내용은 공식 안내를 확인하세요.</p>
  </section>;
}
