// 고객 센터 화면을 표시합니다.
import React, { useState } from "react";
import PageHeader from "../components/PageHeader";
import { FaChevronDown, FaFileAlt, FaHeadset, FaShieldAlt, FaUserCircle } from "react-icons/fa";
import { loadUserState, saveUserState } from "../utils/userStateSync";

const warnings = [
  "계약금·보증금 지급 전 등기부등본과 선순위 권리를 확인하세요.",
  "보증 가능 여부와 지원 자격은 반드시 공식 기관에서 최종 확인하세요.",
  "계약서 특약은 모호한 표현 없이 구체적으로 작성하세요.",
];

const categories = [[<FaHeadset />, "서비스 이용", "매물 추천·생활비 분석 사용 방법"], [<FaFileAlt />, "계약서·서류 검토", "OCR 분석, 서류 업로드, 체크리스트"], [<FaShieldAlt />, "주거지원 정책", "청년 월세, LH·SH, 지역 이사 지원"], [<FaUserCircle />, "계정·로그인", "회원가입, 로그인, 개인정보 관리"]];

function CustomerCenterPage({ onNavigate, onNotify }) {
  const [openIndex, setOpenIndex] = useState(null);
  const [inquiry, setInquiry] = useState({ category: "서비스 이용", content: "" });
  const submitInquiry = async () => {
    const content = inquiry.content.trim();
    if (!content) {
      onNotify("문의 내용을 입력해 주세요.");
      return;
    }
    try {
      const saved = await loadUserState("inquiries");
      const inquiries = Array.isArray(saved) ? saved : [];
      await saveUserState("inquiries", [
        { id: `inquiry-${Date.now()}`, category: inquiry.category, content, status: "접수됨", createdAt: new Date().toISOString() },
        ...inquiries,
      ]);
      setInquiry((value) => ({ ...value, content: "" }));
      onNotify("문의가 접수됐어요.");
    } catch {
      onNotify("문의 접수에 실패했어요. 다시 로그인한 뒤 시도해 주세요.");
    }
  };
  const faqs = [["추천 매물은 실제 매물 정보인가요?", "추천 결과는 사용자가 입력한 예산과 생활 조건을 바탕으로 한 데모 정보입니다. 계약 전에는 실제 매물 정보와 현장 상태를 별도로 확인해야 합니다."], ["계약서 분석 결과를 믿고 계약해도 되나요?", "AI 분석은 확인 보조 기능입니다. 특약·등기·보증 관련 사항은 공인중개사와 공식 기관을 통해 최종 확인해야 합니다."], ["청년 주거지원 정책은 자동으로 신청되나요?", "아니요. 이 서비스는 지원 대상 가능성과 필요 서류를 안내합니다. 실제 신청은 각 기관의 공식 공고와 신청 페이지에서 진행해야 합니다."], ["HUG 보증 가능 여부는 어디서 확인하나요?", "주택 주소와 보증금, 선순위 권리 등을 기준으로 HUG 공식 채널에서 확인해야 합니다."], ["지역별 청년 혜택은 어떻게 찾나요?", "선택한 매물 지역의 지자체 공고와 청년정책 포털을 함께 확인하고, 공고별 자격 조건을 비교하세요."], ["문의 답변은 언제 받을 수 있나요?", "데모 화면에서는 실제 문의가 전송되지 않습니다. 운영 시에는 영업일 기준 답변 SLA를 안내할 수 있습니다."]];
  return <section className="customer-page"><style>{`
    .customer-page{width:100%;max-width:1540px;margin:0 auto;color:var(--color-text)}.customer-category-grid{display:grid;grid-template-columns:repeat(4,1fr);gap:16px}.customer-category{padding:21px;border:1px solid var(--color-border);border-radius:14px;background:var(--surface-card);text-align:left}.customer-category i{display:grid;place-items:center;width:42px;height:42px;border-radius:50%;background:var(--color-background);color:var(--color-primary-strong);font-size:20px;font-style:normal}.customer-category b{display:block;margin-top:15px;font-size:17px}.customer-category span{display:block;margin-top:6px;color:var(--color-text-muted);font-size:12px;line-height:1.45}.customer-layout{display:grid;grid-template-columns:1.1fr .9fr;gap:22px;margin-top:24px}.customer-card{padding:26px;border:1px solid var(--color-border);border-radius:16px;background:var(--surface-card)}.customer-card h2{margin:0 0 18px;font-size:23px}.customer-faq-head{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:18px}.customer-faq-head h2{margin:0}.customer-faq-more{display:inline-flex;align-items:center;gap:6px;padding:7px 13px;border:1px solid var(--color-border);border-radius:999px;background:var(--color-surface);color:var(--color-primary-strong);font-size:13px;font-weight:800;cursor:pointer;transition:border-color .2s,background .2s}.customer-faq-more:hover{border-color:var(--color-primary);background:var(--color-surface-soft)}.customer-faq-more span{transition:transform .2s}.customer-faq-more:hover span{transform:translateX(3px)}.customer-faq-item{border-top:1px solid var(--color-border)}.customer-faq-question{display:flex;justify-content:space-between;width:100%;padding:17px 0;border:0;background:transparent;color:var(--color-text-secondary);text-align:left;font-size:14px;font-weight:800}.customer-faq-chevron{flex:none;margin-left:12px;color:var(--color-primary-strong);transition:transform .2s}.customer-faq-question[aria-expanded="true"] .customer-faq-chevron{transform:rotate(180deg)}.customer-faq-answer{max-height:0;overflow:hidden;color:var(--color-text-muted);font-size:13px;line-height:1.6;transition:max-height .25s ease,padding .25s ease}.customer-faq-answer.open{max-height:300px;padding:0 0 17px}.inquiry-card{background:linear-gradient(145deg,var(--color-surface),var(--color-surface-soft))}.inquiry-field{display:grid;gap:8px;margin:14px 0;color:var(--color-text-secondary);font-size:13px;font-weight:800}.inquiry-field select,.inquiry-field textarea{width:100%;padding:12px;border:1px solid var(--color-border);border-radius:8px;background:var(--color-surface);color:var(--color-text);font:inherit}.inquiry-field textarea{min-height:145px;resize:vertical}.inquiry-card button{width:100%;padding:14px;border:0;border-radius:8px;background:var(--color-primary-strong);color:#fff;font-size:15px;font-weight:900}.customer-contract-warning{margin-top:24px;padding:24px 26px;border-radius:15px;background:var(--color-accent-soft)}.customer-contract-warning h2{margin:0 0 16px;color:#79561b;font-size:23px}.customer-contract-warning ul{display:grid;gap:12px;margin:0;padding:0;list-style:none}.customer-contract-warning li{display:flex;align-items:flex-start;gap:10px;color:#705c35;font-size:14px;line-height:1.5}.customer-contract-warning li::before{content:"!";display:grid;place-items:center;width:20px;height:20px;flex:none;border-radius:50%;background:#f2c766;color:#fff;font-weight:900}@media(max-width:900px){.customer-category-grid{grid-template-columns:1fr 1fr}.customer-layout{grid-template-columns:1fr}}@media(max-width:700px){.customer-category-grid{grid-template-columns:1fr}.customer-card,.customer-contract-warning{padding:20px}}
  `}</style><PageHeader title="고객센터" description="서비스 이용 방법과 자주 묻는 질문을 확인하고 문의를 남길 수 있어요." /><section className="customer-category-grid">{categories.map(([icon, title, description]) => <article className="customer-category" key={title}><i>{icon}</i><b>{title}</b><span>{description}</span></article>)}</section><main className="customer-layout"><section className="customer-card"><div className="customer-faq-head"><h2>자주 묻는 질문</h2><button className="customer-faq-more" type="button" onClick={() => onNavigate("community-qna")}>더 보기</button></div>{faqs.map(([question, answer], index) => <article className="customer-faq-item" key={question}><button className="customer-faq-question" type="button" aria-expanded={openIndex === index} onClick={() => setOpenIndex((open) => open === index ? null : index)}><span>{question}</span><FaChevronDown className="customer-faq-chevron" aria-hidden="true" /></button><div className={`customer-faq-answer ${openIndex === index ? "open" : ""}`}>{answer}</div></article>)}</section><aside className="customer-card inquiry-card"><h2>문의 남기기</h2><label className="inquiry-field">문의 유형<select value={inquiry.category} onChange={(event) => setInquiry((value) => ({ ...value, category: event.target.value }))}>{categories.map(([, title]) => <option key={title}>{title}</option>)}</select></label><label className="inquiry-field">문의 내용<textarea value={inquiry.content} onChange={(event) => setInquiry((value) => ({ ...value, content: event.target.value }))} placeholder="개인정보를 제외한 문의 내용을 입력해 주세요." /></label><button className="cta-button" type="button" onClick={submitInquiry}>문의 접수하기</button></aside></main><section className="customer-contract-warning" aria-labelledby="contract-warning-title">
        <h2 id="contract-warning-title">계약 전 꼭 기억하세요</h2>
        <ul>{warnings.map(warning => <li key={warning}>{warning}</li>)}</ul>
      </section></section>;
}

export default CustomerCenterPage;
