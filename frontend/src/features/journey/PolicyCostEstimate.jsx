import React from "react";
import { SkeletonText } from "../../components/Skeleton";
import { amount, isLoanPolicy, loanInterestEstimate } from "./policyCosts.js";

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

function LoanEstimate({ policy, base, rent, maintenance, input, onChange }) {
  const result = loanInterestEstimate(input.principal, input.beforeRate, input.afterRate, input.loanMonths);
  return <>
    <dl className="jpa-cost"><CurrentCost base={base} rent={rent} maintenance={maintenance} /></dl>
    <p className="jpa-calculation-note">대출 한도는 월세에서 차감하지 않아요. 같은 대출 잔액에 두 금리를 적용해 이자 차이를 비교할 수 있어요.</p>
    <fieldset className="jpa-assumptions"><legend>대출 이자 가정 계산</legend>
      {[
        ["principal", "비교할 대출 잔액", "원", 1, 1e12, 1],
        ["beforeRate", "비교 기준 연이율", "%", 0, 100, "0.0001"],
        ["afterRate", "정책 적용 연이율", "%", 0, 100, "0.0001"],
        ["loanMonths", "비교 기간", "개월", 1, 120, 1],
      ].map(([key, label, unit, min, max, step]) => <label key={key}>{label}<span>
        <input type="number" aria-label={label} min={min} max={max} step={step} value={input[key] ?? ""}
          onChange={event => onChange(policy.id, key, event.target.value)} /> {unit}</span></label>)}
    </fieldset>
    <dl className="jpa-savings" aria-live="polite">
      <div><dt>정책 금리 적용 시 월 이자</dt><dd>{result ? won(result.monthlyInterest) : "잔액·금리 입력"}</dd></div>
      <div><dt>월 이자 차이</dt><dd>{result ? difference(result.monthlyDifference) : "—"}</dd></div>
      <div><dt>기간 전체 이자 차이</dt><dd>{result?.totalDifference != null ? difference(result.totalDifference) : result ? "기간 입력" : "—"}</dd></div>
    </dl>
    <p className="jpa-calculation-note">입력한 잔액과 금리가 일정하다는 가정입니다. 원금 상환·수수료는 제외하며, 실제 적용 금리와 자격은 공고에서 확인해 주세요.</p>
  </>;
}

function difference(value) {
  return value === 0 ? "차이 없음" : won(Math.abs(value)) + (value > 0 ? " 절감" : " 증가");
}

export default function PolicyCostEstimate({ cost, selected, base, rent, maintenance, assumptions, onChange, loading, error }) {
  const single = selected.length === 1 && selected[0];
  if (single && single.eligibilityCode !== "ineligible" && isLoanPolicy(single)) {
    return <LoanEstimate policy={single} base={base} rent={rent} maintenance={maintenance} input={assumptions[single.id] || {}} onChange={onChange} />;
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
