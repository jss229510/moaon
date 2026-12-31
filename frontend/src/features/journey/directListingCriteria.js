export function wantsDirectListings(request) {
  if (request?.agent !== "homes") return false;
  if (request.searchMode) return request.searchMode !== "commute";
  const text = (request.text ?? "").replace(/(?:출퇴근|통근|출근|직장|근무지)(?:\s*(?:거리|시간|조건))?(?:은|는|을|를|이|가)?\s*(?:상관\s*없|빼고|제외|말고|무관)/g, "");
  return !request.workplace && !request.commute_minutes && !request.commute_mode
    && !/출퇴근|통근|출근|직장|근무지/.test(text);
}

// 저장된 주거 조건은 기본값으로만 사용한다. 이번 요청에 명시된 가격이 우선이다.
export function directListingCriteria(request, saved) {
  const target = saved?.targetRegions?.[0];
  const region = request.region || (target && [target.sido, target.sigungu].filter(Boolean).join(" ")) || "";
  const lease = request.rent_manwon != null || /월세/.test(request.text) ? "월세"
    : /전세/.test(request.text) ? "전세" : saved?.dealType || "월세";
  const deposit = request.deposit_manwon ?? saved?.depositBudget;
  return { region, lease, budgetManwon: lease === "월세" ? request.rent_manwon ?? saved?.rentBudget : deposit,
    depositManwon: deposit, room: saved?.roomTypes?.length === 1 ? saved.roomTypes[0] : null };
}
