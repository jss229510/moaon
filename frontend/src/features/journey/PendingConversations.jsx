import React, { useEffect, useRef, useState } from "react";
import { FiLayers, FiMapPin, FiSidebar, FiX } from "react-icons/fi";
import Skeleton from "../../components/Skeleton";
import { taskMemory } from "./taskMemory";

const lastActivity = new Intl.DateTimeFormat("ko-KR", {
  timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});

function ConversationTime({ updatedAt }) {
  const timestamp = Date.parse(updatedAt);
  if (!Number.isFinite(timestamp)) return <small>시간 기록 없음</small>;
  const label = lastActivity.format(timestamp);
  return <time dateTime={updatedAt} aria-label={`마지막 대화 ${label} 한국 시간`} title="마지막 대화 (한국 시간)">{label}</time>;
}

export default function PendingConversations({ taskLabel, onResume, busy }) {
  const drawer = useRef(null);
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!open) return;
    let request;
    function refresh() {
      request?.abort();
      const controller = new AbortController();
      request = controller;
      setFailed(false);
      taskMemory({ action: "list" }, { signal: controller.signal }).then(({ pending }) => {
        if (!controller.signal.aborted) setItems(pending);
      }).catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    }
    function forget({ detail }) {
      setItems(previous => previous?.filter(item => item.id !== detail) ?? null);
    }
    refresh();
    window.addEventListener("focus", refresh);
    window.addEventListener("maru:refresh-pending", refresh);
    window.addEventListener("maru:task-completed", forget);
    return () => {
      request?.abort();
      window.removeEventListener("focus", refresh);
      window.removeEventListener("maru:refresh-pending", refresh);
      window.removeEventListener("maru:task-completed", forget);
    };
  }, [open]);

  function closeFromBackdrop(event) {
    if (event.target !== drawer.current) return;
    const { left, right, top, bottom } = drawer.current.getBoundingClientRect();
    if (event.clientX < left || event.clientX >= right || event.clientY < top || event.clientY >= bottom) {
      drawer.current.close();
    }
  }

  return <>
    <button className="agent-pending-toggle" type="button" aria-haspopup="dialog"
      aria-controls="agent-pending-drawer" aria-expanded={open}
      onClick={() => { drawer.current.showModal(); setOpen(true); }}>
      <FiSidebar aria-hidden="true" />대화 목록
    </button>
    <dialog ref={drawer} id="agent-pending-drawer" className="agent-pending" aria-labelledby="agent-pending-title"
      onClick={closeFromBackdrop} onClose={() => { setOpen(false); setItems(null); setFailed(false); }}>
    <header><h2 id="agent-pending-title">진행 중인 대화</h2>
      {items && <span aria-label={`대화 ${items.length}개`}>{items.length}</span>}
      <button className="agent-pending-close" type="button" aria-label="대화 목록 닫기" onClick={() => drawer.current.close()}>
        <FiX aria-hidden="true" />
      </button>
    </header>
    {failed ? <p role="status">목록을 불러오지 못했어요. <button type="button"
      onClick={() => window.dispatchEvent(new Event("maru:refresh-pending"))}>다시 시도</button></p>
      : !items ? <Skeleton variant="conversation" label="대화를 불러오고 있어요." />
        : !items.length && <p>이어서 할 대화가 없어요.</p>}
    {items?.length > 0 && <ul>{items.map(item => {
      const policy = item.kind === "policy";
      const Icon = policy ? FiLayers : FiMapPin;
      return <li key={item.id}><button type="button" disabled={busy} onClick={() => { drawer.current.close(); onResume(item.id); }}>
        <Icon aria-hidden="true" />
        <span className="agent-pending-content">
          <span className="agent-pending-meta">
            <small>{policy ? "정책 검토" : "매물 찾기"}{item.count > 1 && ` · 대화 ${item.count}개`}</small>
            <ConversationTime updatedAt={item.updatedAt} />
          </span>
          <strong>{taskLabel(item)}</strong>
        </span>
      </button></li>;
    })}</ul>}
    </dialog>
  </>;
}
