import React from "react";
import { SkeletonText } from "../../components/Skeleton";
import { amount, isLoanPolicy } from "./policyCosts.js";

const fields = [
  ["monthlyWon", "매달 월세에서 줄어드는 금액", "원"],
  ["months", "월세 지원 기간", "개월"],
  ["onceWon", "일회성 지원금", "원"],
];
const won = value => value.toLocaleString("ko-KR") + "원";

function CurrentCost({ base, rent, maintenance }) {
  if (base != null) return <div><dt>현재 월세 + 관리비</dt><dd>{won(base)}</dd></div>;
  if (rent != null) return <div><dt>현재 월세</dt><dd>{won(rent)}<small>관리비 미확인</small></dd></div>;
  return <div><dt>현재 주거비</dt><dd>{maintenance == null ? "월세·관리비 미확인" : "월세 미확인"}</dd></div>;
}

export default function PolicyCostEstimate({ cost, selected, base, rent, maintenance, assumptions, onChange, loading, error }) {
  const single = selected.length === 1 && selected[0];
  if (single && single.eligibilityCode !== "ineligible" && isLoanPolicy(single)) {
    return <dl className="jpa-cost"><CurrentCost base={base} rent={rent} maintenance={maintenance} /></dl>;
  }
  const monthlyMissing = rent == null ? "월세 정보 필요" : "월 지원액 필요";
  const value = (n, fallback) => n !== null ? won(n) : selected.length ? fallback : "—";
  const blocked = selected.some(p => p.eligibilityCode === "ineligible" || isLoanPolicy(p)) ||
    (selected.length > 1 && selected.some(p => p.stacking !== "allowed"));
  return <>
    <dl className="jpa-cost">
      <CurrentCost base={base} rent={rent} maintenance={maintenance} />
      <div><dt>지원 후 예상 월 지출</dt><dd>{value(cost.after, blocked ? "조합 계산 불가" : rent == null ? "월세 확인 필요" : maintenance == null ? "관리비 확인 필요" : monthlyMissing)}</dd></div>
    </dl>
    <dl className="jpa-savings">
      <div><dt>첫 달 월세 절감액</dt><dd>{value(cost.monthly, blocked ? "—" : monthlyMissing)}</dd></div>
      <div><dt>일회성 지원</dt><dd>{value(cost.once, blocked ? "—" : "일회성 금액 필요")}</dd></div>
      <div><dt>지원기간 전체 합계</dt><dd>{value(cost.total, blocked ? "—" : cost.once === null || cost.monthly === null ? "지원액 필요" : "기간 필요")}</dd></div>
    </dl>
    <p className="jpa-calculation-note" role="status">{loading ? <SkeletonText width="14em" label="정책 자료를 불러오고 있어요." /> : error ? "정책 자료를 다시 확인해 주세요." : cost.note}</p>
    {!blocked && selected.map(policy => {
      const missing = fields.filter(([key]) => amount(policy[key]) === null &&
        (key !== "months" || policy.monthlyWon !== 0));
      if (!missing.length) return null;
      return <details className="jpa-assumptions" key={policy.id}>
        <summary>{policy.title} 가정값 입력</summary>
        <p>공고를 보고 직접 입력해 비교할 수 있어요. 대출 원금은 제외하고, 해당 없는 지원은 0원으로 입력하세요. 가정값은 이 화면에서만 사용합니다.</p>
        {missing.map(([key, label, unit]) => <label key={key}>{label}
          <span><input type="number" aria-label={policy.title + " " + label} min={key === "months" ? 1 : 0}
            max={key === "months" ? 120 : 1e12} step="1" value={assumptions[policy.id]?.[key] ?? ""}
            onChange={event => onChange(policy.id, key, event.target.value)} /> {unit}</span>
        </label>)}
      </details>;
    })}
  </>;
}
