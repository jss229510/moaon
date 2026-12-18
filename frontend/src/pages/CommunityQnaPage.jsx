// 커뮤니티 질문 답변 화면을 표시합니다.
import React, { useEffect, useMemo, useState } from "react";
import PageHeader from "../components/PageHeader";
import { apiRequest, getServerSession } from "../utils/apiClient";

const categories = ["전체", "지역·매물", "계약·보증", "청년 지원", "이사 준비"];

const initialQuestions = [
  {
    id: 8,
    category: "계약·보증",
    title: "HUG 보증보험 가입 거절되면 계약금 돌려받을 수 있나요?",
    body: "계약서에 보증보험 가입 불가 시 계약 해제 특약을 넣으려고 하는데, 문구를 어떻게 써야 하는지 궁금합니다.",
    author: "이사준비중",
    date: "2026.11.17",
    helpful: 24,
    answers: [
      { author: "운영팀", official: true, text: "'임차인의 전세보증금 반환보증 가입이 불가한 경우 본 계약은 무효로 하며, 임대인은 계약금 전액을 즉시 반환한다'처럼 조건과 반환 시점을 구체적으로 적는 것이 좋아요. 최종 문구는 공인중개사와 함께 확인하세요." },
      { author: "성수동새내기", text: "저도 같은 특약 넣었는데 중개사분이 먼저 문구를 제안해 주셨어요. 계약 전에 꼭 요청해 보세요." },
    ],
  },
  {
    id: 7,
    category: "청년 지원",
    title: "청년 월세 지원이랑 지자체 이사비 지원 같이 받을 수 있나요?",
    body: "서울로 이직하면서 이사하게 됐는데 두 가지 지원을 중복으로 신청 가능한지 알고 싶어요.",
    author: "판교출근러",
    date: "2026.11.16",
    helpful: 18,
    answers: [
      { author: "운영팀", official: true, text: "정책마다 중복 수혜 제한 조건이 달라요. 지원 공고의 '중복 지원 제한' 항목을 확인하고, 애매하면 해당 지자체 담당 부서에 문의하는 것이 가장 정확합니다." },
    ],
  },
  {
    id: 6,
    category: "지역·매물",
    title: "강남 출근이면 성수랑 왕십리 중에 어디가 더 나을까요?",
    body: "월세 예산 70만 원 정도이고 통근 40분 이내를 원해요. 실제로 살아보신 분들 의견 궁금합니다.",
    author: "통근40분",
    date: "2026.11.15",
    helpful: 11,
    answers: [
      { author: "왕십리3년차", text: "왕십리는 환승 노선이 많아서 출근 경로 선택지가 넓어요. 대신 역 근처는 저녁에 조금 시끄러운 편입니다." },
      { author: "성수거주", text: "성수는 생활 인프라는 좋은데 같은 예산이면 방 크기가 작아지는 편이에요. 매물 비교 화면에서 월 고정지출과 면적을 함께 확인해 보세요." },
    ],
  },
  {
    id: 5,
    category: "이사 준비",
    title: "전입신고는 이사 당일에 꼭 해야 하나요?",
    body: "입주일이 금요일이라 주말이 끼는데, 월요일에 해도 괜찮을지 궁금해요.",
    author: "첫자취",
    date: "2026.11.14",
    helpful: 9,
    answers: [
      { author: "운영팀", official: true, text: "전입신고는 이사 후 14일 이내에 하면 되지만, 대항력은 전입신고 다음 날 0시부터 생기기 때문에 가능한 한 빨리 하는 것이 안전해요. 정부24에서 온라인 신고도 가능합니다." },
    ],
  },
  {
    id: 4,
    category: "계약·보증",
    title: "등기부등본에서 근저당 금액이 어느 정도면 위험한가요?",
    body: "매물 등기부를 떼 봤는데 근저당이 잡혀 있어요. 보증금이랑 합쳐서 어느 정도면 피해야 할까요?",
    author: "꼼꼼체크",
    date: "2026.11.12",
    helpful: 31,
    answers: [],
  },
  {
    id: 3,
    category: "청년 지원",
    title: "LH 청년 매입임대 신청할 때 소득 기준은 세전인가요?",
    body: "공고문에 월평균 소득 기준이 있는데 세전 기준인지 세후 기준인지 헷갈립니다.",
    author: "청약도전",
    date: "2026.11.10",
    helpful: 7,
    answers: [
      { author: "작년당첨자", text: "제가 신청했을 때는 세전 기준으로 계산했어요. 다만 공고마다 다를 수 있으니 공고문 소득 산정 기준을 꼭 확인하세요." },
    ],
  },
  {
    id: 2,
    category: "이사 준비",
    title: "포장이사 견적은 보통 몇 군데 받아보시나요?",
    body: "원룸에서 투룸으로 옮기는데 견적 차이가 너무 커서 고민이에요.",
    author: "짐많은편",
    date: "2026.11.08",
    helpful: 5,
    answers: [],
  },
];

function maskAuthor(name) {
  return name.length <= 2 ? `${name[0]}*` : `${name.slice(0, 2)}${"*".repeat(Math.min(name.length - 2, 3))}`;
}

// 서버 응답(이용자 질문 + 예시 질문의 도움돼요 기록)을 화면용 목록으로 합칩니다.
function mergeCommunity(response) {
  const posts = (response?.questions ?? []).map((question) => ({
    ...question,
    helpful: question.helpfulCount,
    author: question.mine ? "나" : question.author,
  }));
  const seeds = initialQuestions.map((question) => {
    const votes = response?.helpful?.[question.id];
    return { ...question, helpful: question.helpful + (votes?.count ?? 0), helped: Boolean(votes?.helped) };
  });
  return [...posts, ...seeds];
}

function CommunityQnaPage({ onNavigate, onNotify }) {
  const [questions, setQuestions] = useState(initialQuestions);
  const [isServerReady, setIsServerReady] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [category, setCategory] = useState("전체");
  const [keyword, setKeyword] = useState("");
  const [sort, setSort] = useState("latest");
  const [openId, setOpenId] = useState(null);
  const [helpedIds, setHelpedIds] = useState([]);

  useEffect(() => {
    let cancelled = false;
    apiRequest("/api/community/questions")
      .then((response) => {
        if (cancelled) return;
        const merged = mergeCommunity(response);
        setQuestions(merged);
        setHelpedIds(merged.filter((question) => question.helped).map((question) => question.id));
        setIsServerReady(true);
      })
      .catch(() => {
        // 서버에 연결할 수 없으면 예시 질문만 보여 주고, 새 글은 이 화면에서만 유지합니다.
        if (!cancelled) setIsServerReady(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);
  const [isWriting, setIsWriting] = useState(false);
  const [draft, setDraft] = useState({ category: categories[1], title: "", body: "" });

  const visibleQuestions = useMemo(() => {
    const query = keyword.trim().toLowerCase();
    const filtered = questions.filter((question) => {
      const matchesCategory = category === "전체" || question.category === category;
      const matchesKeyword = !query || `${question.title} ${question.body}`.toLowerCase().includes(query);
      return matchesCategory && matchesKeyword;
    });
    return [...filtered].sort((a, b) => (sort === "helpful" ? b.helpful - a.helpful : b.id - a.id));
  }, [questions, category, keyword, sort]);

  const applyHelpful = (id, helped, delta) => {
    setHelpedIds((ids) => (helped ? [...new Set([...ids, id])] : ids.filter((value) => value !== id)));
    setQuestions((list) => list.map((question) => (question.id === id ? { ...question, helpful: question.helpful + delta } : question)));
  };

  const toggleHelpful = (id) => {
    const alreadyHelped = helpedIds.includes(id);
    if (!isServerReady) {
      applyHelpful(id, !alreadyHelped, alreadyHelped ? -1 : 1);
      return;
    }
    if (!getServerSession()) {
      onNotify("로그인하면 도움돼요를 남길 수 있어요.");
      return;
    }
    applyHelpful(id, !alreadyHelped, alreadyHelped ? -1 : 1);
    apiRequest(`/api/community/questions/${id}/helpful`, { method: "POST" })
      .then((result) => {
        if (result.helped === !alreadyHelped) return;
        // 다른 탭에서 이미 바뀐 경우 서버 상태에 맞춥니다.
        applyHelpful(id, result.helped, alreadyHelped ? 1 : -1);
      })
      .catch((error) => {
        applyHelpful(id, alreadyHelped, alreadyHelped ? 1 : -1);
        onNotify(error.message || "도움돼요를 저장하지 못했어요.");
      });
  };

  const showNewQuestion = (question, message) => {
    setQuestions((list) => [question, ...list.filter((item) => item.id !== question.id)]);
    setDraft({ category: categories[1], title: "", body: "" });
    setIsWriting(false);
    setCategory("전체");
    setKeyword("");
    setSort("latest");
    setOpenId(question.id);
    onNotify(message);
  };

  const addLocalQuestion = () => {
    const today = new Date();
    const date = `${today.getFullYear()}.${String(today.getMonth() + 1).padStart(2, "0")}.${String(today.getDate()).padStart(2, "0")}`;
    const nextId = Math.max(...questions.map((question) => question.id)) + 1;
    showNewQuestion(
      { id: nextId, category: draft.category, title: draft.title.trim(), body: draft.body.trim(), author: "나", date, helpful: 0, answers: [] },
      "서버에 연결하지 못해 이 화면에만 질문을 보여 줘요. 새로고침하면 사라집니다.",
    );
  };

  const submitQuestion = async (event) => {
    event.preventDefault();
    if (isSubmitting) return;
    if (!draft.title.trim() || !draft.body.trim()) {
      onNotify("질문 제목과 내용을 모두 입력해 주세요.");
      return;
    }
    if (!isServerReady) {
      addLocalQuestion();
      return;
    }
    if (!getServerSession()) {
      onNotify("로그인하면 질문을 남길 수 있어요. 작성한 내용은 그대로 남겨 둘게요.");
      return;
    }
    setIsSubmitting(true);
    try {
      const saved = await apiRequest("/api/community/questions", {
        method: "POST",
        body: JSON.stringify({ category: draft.category, title: draft.title.trim(), body: draft.body.trim() }),
      });
      showNewQuestion({ ...saved, helpful: saved.helpfulCount, author: "나" }, "질문이 등록되었어요. 다른 이용자도 볼 수 있어요.");
    } catch (error) {
      onNotify(error.message || "질문을 저장하지 못했어요. 잠시 후 다시 시도해 주세요.");
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <section className="qna-page">
      <style>{`
        .qna-page{width:100%;max-width:1540px;margin:0 auto;color:var(--color-text)}
        .qna-page button{font:inherit;cursor:pointer}
        .qna-back{display:inline-flex;align-items:center;gap:6px;margin-top:8px;padding:0;border:0;background:transparent;color:var(--color-text-muted);font-size:13px;font-weight:800}
        .qna-back:hover{color:var(--color-primary-strong)}
        .qna-write-button{flex:none;padding:13px 20px;border:0;border-radius:8px;background:var(--color-primary-strong);color:#fff;font-size:14px;font-weight:900}
        .qna-write-button:hover{background:var(--color-primary)}
        .qna-form{display:grid;gap:12px;margin-bottom:22px;padding:22px;border:1px solid var(--color-border);border-radius:15px;background:linear-gradient(145deg,var(--color-surface),var(--color-surface-soft))}
        .qna-form-row{display:grid;grid-template-columns:180px 1fr;gap:12px}
        .qna-form select,.qna-form input,.qna-form textarea{width:100%;padding:12px;border:1px solid var(--color-border);border-radius:8px;background:var(--color-surface);color:var(--color-text);font:inherit;font-size:14px}
        .qna-form textarea{min-height:110px;resize:vertical}
        .qna-form-actions{display:flex;justify-content:flex-end;gap:8px}
        .qna-form-actions button{padding:11px 18px;border-radius:8px;font-size:13px;font-weight:900}
        .qna-form-actions .cancel{border:1px solid var(--color-border);background:var(--color-surface);color:var(--color-text-muted)}
        .qna-form-actions .submit{border:0;background:var(--color-primary-strong);color:#fff}
        .qna-toolbar{display:flex;align-items:center;justify-content:space-between;gap:16px;flex-wrap:wrap;margin-bottom:14px}
        .qna-chips{display:flex;flex-wrap:wrap;gap:8px}
        .qna-chip{padding:8px 14px;border:1px solid var(--color-border);border-radius:999px;background:var(--color-surface);color:var(--color-text-secondary);font-size:13px;font-weight:800}
        .qna-chip:hover{border-color:var(--color-primary)}
        .qna-chip.active{border-color:var(--color-primary);background:var(--color-primary-strong);color:#fff}
        .qna-tools{display:flex;align-items:center;gap:10px}
        .qna-search{width:240px;padding:9px 13px;border:1px solid var(--color-border);border-radius:8px;background:var(--color-surface);color:var(--color-text);font:inherit;font-size:13px}
        .qna-search:focus,.qna-form select:focus,.qna-form input:focus,.qna-form textarea:focus{outline:2px solid var(--color-primary-tint);border-color:var(--color-primary)}
        .qna-sort{display:flex;padding:3px;border-radius:8px;background:var(--color-surface-soft)}
        .qna-sort button{padding:6px 11px;border:0;border-radius:6px;background:transparent;color:var(--color-text-muted);font-size:12px;font-weight:800}
        .qna-sort button.active{background:var(--color-surface);color:var(--color-primary-strong);box-shadow:0 1px 4px rgb(var(--color-primary-rgb) / 0.102)}
        .qna-list{border:1px solid var(--color-border);border-radius:15px;background:var(--surface-card);overflow:hidden}
        .qna-item{border-top:1px solid var(--color-border)}
        .qna-item:first-child{border-top:0}
        .qna-question{display:block;width:100%;padding:19px 22px;border:0;background:transparent;color:inherit;text-align:left}
        .qna-question:hover{background:var(--color-surface)}
        .qna-badges{display:flex;gap:6px;margin-bottom:9px}
        .qna-badge{padding:3px 8px;border-radius:5px;background:var(--color-surface-soft);color:var(--color-text-secondary);font-size:11px;font-weight:800}
        .qna-badge.done{background:var(--color-background);color:var(--color-primary-strong)}
        .qna-badge.wait{background:var(--color-accent-soft);color:var(--color-text-muted)}
        .qna-title-row{display:flex;gap:16px}
        .qna-title-row b{font-size:16px;line-height:1.45;color:var(--color-text)}
        .qna-preview{margin:6px 0 0;color:var(--color-text-muted);font-size:13px;line-height:1.55;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
        .qna-question[aria-expanded="true"] .qna-preview{white-space:normal}
        .qna-meta{display:flex;flex-wrap:wrap;gap:12px;margin-top:10px;color:var(--color-text-muted);font-size:12px}
        .qna-detail{padding:0 22px 20px}
        .qna-answer{margin-top:10px;padding:15px 17px;border-radius:11px;background:var(--color-surface-soft)}
        .qna-answer.official{background:var(--color-surface-soft);border:1px solid var(--color-border)}
        .qna-answer-author{display:flex;align-items:center;gap:6px;margin-bottom:6px;color:var(--color-text-secondary);font-size:13px;font-weight:900}
        .qna-answer-author em{padding:2px 6px;border-radius:4px;background:var(--color-primary-strong);color:#fff;font-size:10px;font-style:normal}
        .qna-answer p{margin:0;color:var(--color-text-muted);font-size:13px;line-height:1.65}
        .qna-no-answer{margin-top:10px;padding:15px 17px;border-radius:11px;background:#f6f6f4;color:var(--color-text-muted);font-size:13px}
        .qna-helpful{display:inline-flex;align-items:center;gap:6px;margin-top:13px;padding:7px 12px;border:1px solid var(--color-border);border-radius:999px;background:var(--color-surface);color:var(--color-text-muted);font-size:12px;font-weight:800}
        .qna-helpful:hover{border-color:var(--color-primary)}
        .qna-helpful.active{border-color:var(--color-primary);background:var(--color-background);color:var(--color-primary-strong)}
        .qna-empty{padding:48px 20px;color:var(--color-text-muted);font-size:14px;text-align:center}
        .qna-notice{margin:14px 0 0;color:var(--color-text-muted);font-size:12px}
        @media(max-width:760px){
          .qna-write-button{width:100%;margin-top:18px}
          .qna-form-row{grid-template-columns:1fr}
          .qna-tools{width:100%}
          .qna-search{flex:1;width:auto;min-width:0}
          .qna-question{padding:17px}
          .qna-detail{padding:0 17px 17px}
        }
      `}</style>

      <button className="qna-back" type="button" onClick={() => onNavigate("customer-center")}>고객센터로 돌아가기</button>

      <PageHeader title="고객센터" description="다른 이용자의 질문을 읽고 이사·계약·청년 지원에 관해 질문할 수 있어요.">
        <button className="qna-write-button cta-button" type="button" onClick={() => setIsWriting((value) => !value)}>{isWriting ? "작성 닫기" : "질문 남기기"}</button>
      </PageHeader>

      {isWriting && (
        <form className="qna-form" onSubmit={submitQuestion}>
          <div className="qna-form-row">
            <select value={draft.category} onChange={(event) => setDraft((value) => ({ ...value, category: event.target.value }))} aria-label="질문 분류">
              {categories.slice(1).map((name) => <option key={name}>{name}</option>)}
            </select>
            <input value={draft.title} onChange={(event) => setDraft((value) => ({ ...value, title: event.target.value }))} placeholder="질문 제목을 입력해 주세요." aria-label="질문 제목" maxLength={80} />
          </div>
          <textarea value={draft.body} onChange={(event) => setDraft((value) => ({ ...value, body: event.target.value }))} placeholder="상황을 구체적으로 적어 주면 더 정확한 답변을 받을 수 있어요. 주소·연락처 같은 개인정보는 입력하지 마세요." aria-label="질문 내용" />
          <div className="qna-form-actions">
            <button className="cancel" type="button" onClick={() => setIsWriting(false)}>취소</button>
            <button className="submit cta-button" type="submit" disabled={isSubmitting}>{isSubmitting ? "등록 중…" : "등록하기"}</button>
          </div>
        </form>
      )}

      <div className="qna-toolbar">
        <div className="qna-chips">
          {categories.map((name) => <button className={`qna-chip ${category === name ? "active" : ""}`} type="button" key={name} onClick={() => setCategory(name)}>{name}</button>)}
        </div>
        <div className="qna-tools">
          <input className="qna-search" type="search" value={keyword} onChange={(event) => setKeyword(event.target.value)} placeholder="질문 검색" aria-label="질문 검색" />
          <div className="qna-sort">
            <button className={sort === "latest" ? "active" : ""} type="button" onClick={() => setSort("latest")}>최신순</button>
            <button className={sort === "helpful" ? "active" : ""} type="button" onClick={() => setSort("helpful")}>도움순</button>
          </div>
        </div>
      </div>

      <div className="qna-list">
        {visibleQuestions.length === 0 && <p className="qna-empty">조건에 맞는 질문이 없어요. 직접 질문을 남겨 보세요.</p>}
        {visibleQuestions.map((question) => {
          const isOpen = openId === question.id;
          const hasAnswer = question.answers.length > 0;
          return (
            <article className="qna-item" key={question.id}>
              <button className="qna-question" type="button" aria-expanded={isOpen} onClick={() => setOpenId(isOpen ? null : question.id)}>
                <div className="qna-badges">
                  <span className="qna-badge">{question.category}</span>
                  <span className={`qna-badge ${hasAnswer ? "done" : "wait"}`}>{hasAnswer ? "답변완료" : "답변대기"}</span>
                </div>
                <div className="qna-title-row"><b>{question.title}</b></div>
                <p className="qna-preview">{question.body}</p>
                <div className="qna-meta">
                  <span>{question.author === "나" ? "나" : maskAuthor(question.author)}</span>
                  <span>{question.date}</span>
                  <span>답변 {question.answers.length}</span>
                  <span>도움돼요 {question.helpful}</span>
                </div>
              </button>
              {isOpen && (
                <div className="qna-detail">
                  {hasAnswer
                    ? question.answers.map((answer, index) => (
                        <div className={`qna-answer ${answer.official ? "official" : ""}`} key={index}>
                          <div className="qna-answer-author">{answer.official ? "운영팀" : maskAuthor(answer.author)}{answer.official && <em>공식</em>}</div>
                          <p>{answer.text}</p>
                        </div>
                      ))
                    : <p className="qna-no-answer">아직 답변이 없어요. 운영팀과 다른 이용자의 답변을 기다리고 있어요.</p>}
                  <button className={`qna-helpful ${helpedIds.includes(question.id) ? "active" : ""}`} type="button" onClick={() => toggleHelpful(question.id)}>👍 도움돼요 {question.helpful}</button>
                </div>
              )}
            </article>
          );
        })}
      </div>
      <p className="qna-notice">이용자 답변은 개인 경험에 기반한 참고 정보예요. 계약·보증·지원 자격은 반드시 공식 기관에서 최종 확인하세요.</p>
    </section>
  );
}

export default CommunityQnaPage;
