import React from "react";
import "./LhRequirements.css";

// 현재 API는 항목을 "[대상명]\n- 서류명\n  · 조건" 형태로 전송합니다.
// 별도 검토한 요약이 없는 공고는 대상별로 접고, 공통 여부를 추정하지 않습니다.
function readBlocks(value = "") {
  return (value || "").split(/\r?\n\s*\r?\n/).map(part => {
    const match = part.trim().match(/^\[([^\n]+)\]\r?\n([\s\S]+)$/);
    return match ? { title: match[1], body: match[2] } : null;
  }).filter(Boolean);
}

function fallback(policy) {
  const labels = readBlocks(policy.eligibility).map(block => block.title);
  const summaries = (policy.applicantSummaries || []).map(s => s.applicantGroup);
  // 184개 조건의 제목을 전부 출력하지 않고, 명확히 인식되는 대상명만 사용합니다.
  const names = [...labels, ...summaries].map(s => (s || "").replace(/\s+/g, "").replace(/계층$/, ""));
  const targets = [...new Set(names.filter(s =>
    /^(대학생|취업준비생|청년|사회초년생|신혼부부|예비신혼부부|한부모가족|고령자|주거급여수급자|예술인)$/.test(s)
  ))];
  const blocks = readBlocks(policy.documents);
  const isCommon = block => /^(공통|공통 서류|공통 제출서류)$/.test(block.title);
  const common = blocks.filter(isCommon).map(block => block.body);
  const groups = blocks.filter(block => !isCommon(block)).map(({ title, body }) => ({
    title: title === "대상 미기재" ? "대상 확인 필요" : title,
    items: [body],
  }));
  if (!blocks.length && policy.documents?.trim()) {
    groups.push({ title: "추출 내용 확인", items: [policy.documents] });
  }
  return { targets, common, groups };
}

function DocumentList({ items }) {
  return <ul>{[...new Set(items)].map(item => <li key={item}>{item}</li>)}</ul>;
}

function DocumentGroup({ group }) {
  return (
    <details>
      <summary>{group.title}</summary>
      <div>
        <DocumentList items={group.items} />
        {group.note && <p>{group.note}</p>}
        {group.children?.map(child => <DocumentGroup key={child.title} group={child} />)}
      </div>
    </details>
  );
}

export default function LhRequirements({ policy }) {
  const summary = policy.lhDisplay ?? null;
  const view = summary ?? fallback(policy);

  return (
    <section className="pl-lh lh-compact" aria-label="LH 공고문 신청 요건">
      <p>주요 항목만 표시합니다. 자동 추출 내용은 검토가 필요하며, 최종 기준은 최신 공고 원문에서 확인하세요.</p>
      <details>
        <summary>지원 대상</summary>
        <div>
          {view.targets.length > 0
            ? <ul className="lh-targets">{view.targets.map(name => <li key={name}>{name}</li>)}</ul>
            : <p>지원 대상은 공고 원문에서 확인해 주세요.</p>}
        </div>
      </details>
      <details>
        <summary>제출 서류</summary>
        <div>
          <strong>공통 서류</strong>
          {view.common.length > 0
            ? <DocumentList items={view.common} />
            : <p>공통 서류는 공고 원문에서 확인해 주세요.</p>}
          {view.commonNote && <p>{view.commonNote}</p>}
          {view.groups.length > 0 && <strong>대상별·상황별 서류</strong>}
          {view.groups.map(group => <DocumentGroup key={group.title} group={group} />)}
          {summary && policy.documents?.trim() && (
            <details>
              <summary>AI 추출 내역 전체 보기 · 검토 필요</summary>
              <div>{policy.documents}</div>
            </details>
          )}
        </div>
      </details>
    </section>
  );
}
