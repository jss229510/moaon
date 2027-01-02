// 계산 단위는 원. 누락된 값을 0원으로 간주하면 대출·지원액 미정 공고가 확정 혜택으로 보인다.
export function amount(value, limit = 1e12) {
  return Number.isSafeInteger(value) && value >= 0 && value <= limit ? value : null;
}

export const isLoanPolicy = policy => /대출|융자|이자\s*지원/.test(policy.title);

/* 정책 공고 링크로 대체한 대출 이자 가정 계산.
export function loanInterestEstimate(principal, currentRate, policyRate, months) {
  if (!/^\d+$/.test(principal) || !amount(Number(principal)) ||
      ![currentRate, policyRate].every(rate => /^\d+(\.\d{1,4})?$/.test(rate) && Number(rate) <= 100)) return null;
  const current = Number(principal) * Number(currentRate) / 1200;
  const subsidized = Number(principal) * Number(policyRate) / 1200;
  const delta = current - subsidized;
  return { monthlyInterest: Math.round(subsidized), monthlyDifference: Math.round(delta),
    totalDifference: /^\d+$/.test(months) && Number(months) > 0 && Number(months) <= 120
      ? Math.round(delta * Number(months)) : null };
}

*/

export function policyCosts(selected, rentWon, maintenanceWon, assumptions = {}) {
  const result = { after: null, monthly: null, once: null, total: null, note: "", assumed: false };
  if (!selected.length) return { ...result, note: "검토할 정책을 선택해 주세요." };
  if (selected.some(p => p.eligibilityCode === "ineligible"))
    return { ...result, note: "조건 미충족 정책을 제외한 뒤 계산해 주세요." };
  if (selected.some(isLoanPolicy))
    return { ...result, note: "대출은 월세 지원과 합산하지 않아요. 금리와 한도는 정책 공고에서 확인해 주세요." };
  if (selected.length > 1 && selected.some(p => p.stacking !== "allowed")) {
    return { ...result, note: selected.some(p => p.stacking === "exclusive")
      ? "함께 받을 수 없는 정책이 있어요. 한 건씩 선택해 비교해 주세요."
      : "중복 수급 근거가 없어 합산할 수 없어요. 한 건씩 선택해 확인해 주세요." };
  }
  const rows = selected.map(policy => {
    const input = assumptions[policy.id] || {};
    function get(key, limit) {
      const verified = amount(policy[key], limit);
      if (verified !== null) return verified;
      const raw = input[key];
      if (!raw || !/^\d+$/.test(raw)) return null;
      const parsed = amount(Number(raw), limit);
      if (parsed !== null) result.assumed = true;
      return parsed;
    }
    return { monthly: get("monthlyWon"), months: get("months", 120), once: get("onceWon") };
  });
  const rent = amount(rentWon), maintenance = amount(maintenanceWon);
  if (rows.every(row => row.once !== null)) result.once = rows.reduce((sum, row) => sum + row.once, 0);
  if (rows.every(row => row.monthly !== null)) {
    const firstMonth = rows.reduce((sum, row) => sum + row.monthly, 0);
    if (firstMonth === 0 || rent !== null) result.monthly = Math.min(rent ?? 0, firstMonth);
    if (rent !== null && maintenance !== null && result.monthly !== null)
      result.after = rent + maintenance - result.monthly;
    if (result.once !== null && result.monthly !== null && rows.every(row => row.monthly === 0 || row.months > 0)) {
      // 기간이 다른 정책은 월별로 종료하고, 매달 실제 월세까지만 차감한다.
      result.total = result.once;
      const duration = Math.max(...rows.map(row => row.months || 0));
      for (let month = 1; month <= duration; month++) {
        const support = rows.reduce((sum, row) => sum + (row.months >= month ? row.monthly : 0), 0);
        result.total += Math.min(rent ?? 0, support);
      }
    }
  }
  if (result.assumed) result.note = "직접 입력한 가정값을 포함한 예상액입니다.";
  else if (rows.every(row => row.monthly === null && row.once === null))
    result.note = "이 공고에는 자동 계산에 필요한 직접 지원액이 확인되지 않았어요.";
  else result.note = "공고 금액과 기간을 적용한 예상액입니다. 최대 한도가 있는 공고는 상한 기준이에요.";
  if (selected.some(p => p.eligibilityCode !== "eligible")) result.note += " 실제 수급 자격은 추가 확인이 필요합니다.";
  return result;
}
