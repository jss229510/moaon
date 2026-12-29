import React, { useEffect, useId, useRef, useState } from "react";
import { FiChevronDown, FiMessageCircle, FiThumbsUp } from "react-icons/fi";
import { getServerSession } from "../../utils/apiClient";

const sampleReviews = [
  {
    id: "late-shift", author: "라디오산책", stay: "6개월~1년", posted: "2주 전", helpful: 3,
    text: "야근하고 돌아올 때 큰길 쪽 편의점이 열려 있어서 자주 들렀어요. 주말 저녁엔 골목 쪽에서 오토바이 소리가 좀 들렸고요.",
  },
  {
    id: "evening-walk", author: "퇴근후한바퀴", stay: "1년~3년", posted: "1개월 전", helpful: 5,
    text: "저녁 먹고 공원까지 한 바퀴 돌고 오기 좋았어요. 늦게 나가는 날은 공원 안쪽보다 가로등 있는 큰길로 걸었어요.",
  },
  {
    id: "bus-commute", author: "모닝버스", stay: "3~6개월", posted: "1개월 전", helpful: 2,
    text: "출근할 때 버스를 주로 탔어요. 평일엔 괜찮았는데 일요일 아침엔 배차가 길어서 미리 시간 보고 나가는 게 편했어요.",
  },
  {
    id: "gym", author: "오늘한세트", stay: "6개월~1년", posted: "2개월 전", helpful: 1,
    text: "퇴근하고 근처 헬스장에 다녔어요. 저녁 일곱 시쯤엔 기구 기다릴 때가 있어서 저는 저녁 먹고 조금 늦게 갔어요.",
  },
  {
    id: "weekly-shopping", author: "장바구니둘", stay: "1년~3년", posted: "2개월 전", helpful: 4,
    text: "평소에는 편의점에서 필요한 것만 사고, 큰 장은 주말에 봤어요. 짐이 많은 날은 장바구니 카트 챙기는 게 편하더라고요.",
  },
  {
    id: "night-route", author: "저녁달", stay: "3~6개월", posted: "2개월 전", helpful: 3,
    text: "집 오는 지름길은 밤에 가게들이 일찍 닫아서 조용했어요. 늦으면 조금 돌아가더라도 가게 불이 켜져 있는 큰길로 다녔어요.",
  },
  {
    id: "morning-noise", author: "창가커피", stay: "1년~3년", posted: "3개월 전", helpful: 6,
    text: "평소 밤에는 조용했어요. 아침엔 창문을 열어두면 배달차 소리가 들려서 잠귀 밝으면 방문할 때 시간대 바꿔 가보면 좋을 것 같아요.",
  },
  {
    id: "pharmacy", author: "느린오후", stay: "6개월~1년", posted: "3개월 전", helpful: 0,
    text: "평일 저녁에 약국 갈 일은 크게 불편하지 않았어요. 일요일에 문 연 곳은 따로 찾아봐야 했어요.",
  },
  {
    id: "laundry", author: "빨래한바구니", stay: "3개월 미만", posted: "4개월 전", helpful: 1,
    text: "이불 빨래할 땐 코인세탁소를 썼어요. 비 오는 주말에는 건조기가 다 차 있어서 평일에 가는 게 한결 편했어요.",
  },
  {
    id: "pc-room", author: "고양이발자국", stay: "6개월~1년", posted: "5개월 전", helpful: 2,
    text: "친구 만나 PC방 갈 때 큰길 쪽으로 나갔어요. 거기서 저녁도 해결할 수 있지만 깊은 밤엔 문 닫은 가게가 많았어요.",
  },
];

const reviewCount = 5;
const previewCount = 2;

function reviewsForListing(listingId) {
  const listingHash = Array.from(String(listingId ?? "")).reduce(
    (index, character) => (31 * index + character.codePointAt(0)) % sampleReviews.length, 0,
  );
  const offset = (listingHash * reviewCount + Math.floor(listingHash / 2)) % sampleReviews.length;
  const ordered = [...sampleReviews.slice(offset), ...sampleReviews.slice(0, offset)];
  return ordered.slice(0, reviewCount);
}

async function requestSummary(reviews, preferences, signal) {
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
      reviewContext: { reviews: reviews.map(review => review.text), preferences },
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

export default function MaruSampleReviews({ preferences = [], listingId }) {
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const reviews = reviewsForListing(listingId);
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
      setSummary(await requestSummary(reviews, focus, controller.signal));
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
        <span className="rounded-full bg-stone-100 px-2 py-0.5 text-xs text-stone-700">{reviews.length}개</span>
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
            {loading && <p className="mt-2 text-xs text-emerald-900">마루가 후기 {reviews.length}개를 읽고 있어요.</p>}
            {summary && <div className="mt-3 border-t border-emerald-200 pt-2 text-sm leading-relaxed text-emerald-950">
              <strong>마루 AI 요약</strong>
              <p className="m-0 mt-1 whitespace-pre-line">{summary}</p>
            </div>}
          </div>
          {error && <p role="alert" className="mt-2 text-xs leading-relaxed text-red-800">{error}</p>}
        </div>

        <ol aria-label="예시 후기 목록" className="mx-3.5 my-0 mt-1 list-none divide-y divide-stone-200 p-0">
          {(showAll ? reviews : reviews.slice(0, previewCount)).map(review => <li key={review.id} className="py-3">
            <article aria-label={review.author + "의 예시 후기"}>
              <header className="flex items-center gap-2">
                <span aria-hidden="true" className="grid size-8 shrink-0 place-items-center rounded-full bg-stone-100 text-xs font-bold text-stone-700">
                  {review.author[0]}
                </span>
                <div className="min-w-0">
                  <p className="m-0 text-xs font-bold text-stone-900">{review.author}</p>
                  <div className="flex flex-wrap items-center gap-x-2 text-xs text-stone-600">
                    <span>{review.stay} 거주</span>
                    <span>{review.posted}</span>
                  </div>
                </div>
              </header>
              <p className="m-0 mt-1 break-keep text-xs leading-relaxed text-stone-700">{review.text}</p>
              <span className="mt-2 inline-flex items-center gap-1 rounded-md bg-stone-100 px-2 py-1 text-xs text-stone-700">
                <FiThumbsUp aria-hidden="true" /> 도움돼요 {review.helpful}
              </span>
            </article>
          </li>)}
        </ol>
        <button type="button" aria-expanded={showAll} onClick={() => setShowAll(value => !value)}
          className="mx-3.5 mb-3 cursor-pointer rounded-lg border border-stone-200 bg-white px-3 py-2 text-xs font-semibold text-stone-800 hover:bg-stone-50">
          {showAll ? "후기 접기" : `후기 ${reviews.length}개 모두 보기`}
        </button>
      </div>}
    </div>
  </section>;
}
