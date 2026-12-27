import React, { useEffect, useId, useRef, useState } from "react";
import { FiChevronDown, FiMessageCircle } from "react-icons/fi";
import { getServerSession } from "../../utils/apiClient";

const sampleReviews = [
  {
    id: "after-work",
    author: "퇴근길산책",
    initials: "퇴",
    avatarClass: "bg-amber-100 text-amber-900",
    rating: 4,
    date: "2026-11-28",
    title: "퇴근길에 장보기 편했어요",
    text: "늦게 퇴근한 날에도 편의점에서 간단히 장을 볼 수 있었어요. 창문을 열어두면 차가 지나는 소리가 들렸어요.",
    topics: ["편의점", "도로 소음"],
  },
  {
    id: "park",
    author: "초록산책",
    initials: "초",
    avatarClass: "bg-emerald-100 text-emerald-900",
    rating: 5,
    date: "2026-11-16",
    title: "저녁에 가볍게 걷기 좋았어요",
    text: "저녁 먹고 공원으로 나가 가볍게 걸었어요. 집에 돌아와 창문을 닫으면 바깥 소리는 크게 신경 쓰이지 않았어요.",
    topics: ["공원·산책로", "밤 소음"],
  },
  {
    id: "transit",
    author: "동네한바퀴",
    initials: "동",
    avatarClass: "bg-sky-100 text-sky-900",
    rating: 3,
    date: "2026-10-31",
    title: "버스 타기는 편했고 골목은 조금 어두웠어요",
    text: "출근할 때 버스정류장을 자주 이용했어요. 밤에는 큰길로 돌아왔는데, 지름길 골목 몇 군데는 조명이 어둡게 느껴졌어요.",
    topics: ["버스정류장", "밤길 조명"],
  },
];

async function requestSummary(preferences, signal) {
  const token = getServerSession()?.token;
  if (!token) throw new Error("로그인 후 마루 AI 요약을 이용할 수 있어요.");

  const response = await fetch("/api/maru/chat/stream", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "text/event-stream",
      Authorization: "Bearer " + token,
    },
    body: JSON.stringify({
      message: "예시 후기 요약",
      reviewContext: { reviews: sampleReviews.map(review => review.text), preferences },
    }),
    signal,
  });
  if (response.status === 401) throw new Error("다시 로그인한 뒤 마루 AI 요약을 요청해 주세요.");
  if (response.status === 429 || response.status === 503) {
    throw new Error("요청이 많아요. 잠시 후 다시 시도해 주세요.");
  }
  if (!response.ok || !response.headers.get("content-type")?.includes("text/event-stream")) {
    throw new Error("마루 AI 요약을 불러오지 못했어요. 다시 시도해 주세요.");
  }

  // The summary arrives in a single event. Require completion before displaying it as an AI result.
  const events = (await response.text()).split(/\r?\n\r?\n/);
  let summary = "";
  for (const event of events) {
    const lines = event.split(/\r?\n/);
    const type = lines.find(line => line.startsWith("event:"))?.slice(6).trim() ?? "message";
    if (type === "done" && summary.trim()) return summary.trim();
    if (type !== "message") continue;
    const body = lines.filter(line => line.startsWith("data:")).map(line => line.slice(5).trimStart()).join("\n");
    if (!body) continue;
    const payload = JSON.parse(body);
    if (typeof payload.text === "string") summary += payload.text;
  }
  throw new Error("마루 AI가 요약을 완료하지 못했어요. 다시 시도해 주세요.");
}

export default function MaruSampleReviews({ preferences = [] }) {
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [summary, setSummary] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const request = useRef(null);
  const focus = [...new Set(preferences)].filter(label => typeof label === "string" && label.trim()).slice(0, 10);

  useEffect(() => () => {
    request.current?.abort();
    request.current = null;
  }, []);

  async function summarize() {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setLoading(true);
    setError("");
    try {
      setSummary(await requestSummary(focus, controller.signal));
    } catch (failure) {
      if (!controller.signal.aborted) {
        setError(failure instanceof SyntaxError ? "마루 AI 요약을 읽지 못했어요. 다시 시도해 주세요." :
          failure instanceof TypeError ? "연결을 확인하고 다시 시도해 주세요." : failure.message);
      }
    } finally {
      if (request.current === controller) {
        request.current = null;
        setLoading(false);
      }
    }
  }

  return <section className="px-3.5 pb-3.5" aria-label="마루 예시 후기">
    <div className="overflow-hidden rounded-xl border border-stone-200 bg-white">
      <button type="button" aria-expanded={open} aria-controls={open ? listId : undefined}
        onClick={() => setOpen(value => !value)}
        className="flex w-full cursor-pointer items-center gap-2 border-0 bg-white px-3.5 py-3 text-left text-sm font-bold text-stone-900 hover:bg-stone-50">
        <FiMessageCircle aria-hidden="true" className="shrink-0 text-stone-500" />
        <span>{open ? "예시 후기" : "예시 후기 보기"}</span>
        <span className="rounded-full bg-stone-100 px-2 py-0.5 text-xs text-stone-700">{sampleReviews.length}개</span>
        <FiChevronDown aria-hidden="true" className={open ? "ml-auto shrink-0 rotate-180" : "ml-auto shrink-0"} />
      </button>

      {open && <div id={listId} className="border-t border-stone-200">
        <div className="mx-3.5 mt-3 rounded-lg bg-stone-100 px-3 py-2 text-xs leading-relaxed text-stone-700">
          <strong>시연용 가상 후기</strong>
          <p className="m-0 mt-0.5">실제 거주 후기와 무관하며 추천 점수와 순위 계산에서 제외해요.</p>
        </div>
        <div className="mx-3.5 mt-3 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="m-0 text-sm font-bold text-emerald-950">내 생활선호로 후기 읽기</p>
            <button type="button" disabled={loading || Boolean(summary)} onClick={summarize}
              className="cursor-pointer rounded-lg border-0 bg-emerald-800 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-900 disabled:cursor-default disabled:opacity-60">
              {loading ? "분석 중…" : summary ? "분석 완료" : "마루의 분석"}
            </button>
          </div>
          {focus.length > 0 ? <ul aria-label="요약에 반영할 생활선호" className="m-0 mt-2 flex list-none flex-wrap gap-1 p-0">
            {focus.map(label => <li key={label} className="rounded-full border border-emerald-200 bg-white px-2 py-0.5 text-xs text-emerald-950">
              {label}
            </li>)}
          </ul> : <p className="mt-1 text-xs text-emerald-900">선택한 생활선호가 없으면 후기의 주요 내용을 정리해요.</p>}
          <div aria-live="polite" aria-busy={loading}>
            {loading && <p className="mt-2 text-xs text-emerald-900">마루가 후기 {sampleReviews.length}개를 읽고 있어요.</p>}
            {summary && <div className="mt-3 border-t border-emerald-200 pt-2 text-sm leading-relaxed text-emerald-950">
              <strong>마루 AI 요약</strong>
              <p className="m-0 mt-1 whitespace-pre-line">{summary}</p>
            </div>}
          </div>
          {error && <p role="alert" className="mt-2 text-xs leading-relaxed text-red-800">{error}</p>}
        </div>

        <ol aria-label="예시 후기 목록" className="mx-3.5 my-0 mt-1 list-none divide-y divide-stone-200 p-0">
          {sampleReviews.map(review => <li key={review.id} className="py-3">
            <article aria-label={review.title}>
              <header className="flex items-center gap-2">
                <span aria-hidden="true" className={"grid size-8 shrink-0 place-items-center rounded-full text-xs font-bold " + review.avatarClass}>
                  {review.initials}
                </span>
                <div className="min-w-0">
                  <p className="m-0 text-xs font-bold text-stone-900">{review.author}</p>
                  <div className="flex flex-wrap items-center gap-x-2 text-xs text-stone-600">
                    <span role="img" aria-label={`별점 ${review.rating}점 (5점 만점)`} className="tracking-wide">
                      <span aria-hidden="true" className="text-amber-700">{"★".repeat(review.rating)}</span>
                      <span aria-hidden="true" className="text-stone-400">{"☆".repeat(5 - review.rating)}</span>
                    </span>
                    <time dateTime={review.date}>{review.date.replaceAll("-", ".")}</time>
                  </div>
                </div>
              </header>
              <h3 className="m-0 mt-2 text-sm font-bold text-stone-900">{review.title}</h3>
              <p className="m-0 mt-1 break-keep text-xs leading-relaxed text-stone-700">{review.text}</p>
              <p className="m-0 mt-2 flex flex-wrap gap-1">
                {review.topics.map(topic => <span key={topic} className="rounded-md bg-stone-100 px-2 py-1 text-xs text-stone-700">{topic}</span>)}
              </p>
            </article>
          </li>)}
        </ol>
      </div>}
    </div>
  </section>;
}
