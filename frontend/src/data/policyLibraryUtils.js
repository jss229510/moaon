// 정책 목록 도구 데이터를 정의합니다.
const regionAliases = { 충북: "충청북도", 충남: "충청남도", 전북: "전라북도", 전남: "전라남도", 경북: "경상북도", 경남: "경상남도" };

export function safeExternalUrl(value) {
  try { const url = new URL(value); return ["https:", "http:"].includes(url.protocol) ? url.href : ""; }
  catch { return ""; }
}

function calendarDate(value) {
  const parts = /^(\d{4})(\d{2})(\d{2})$/.exec(value)
    ?? /^(\d{4})[./-](\d{1,2})[./-](\d{1,2})$/.exec(value);
  if (!parts) return null;
  const [, year, month, day] = parts;
  const date = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
  if (date.getUTCFullYear() !== Number(year) || date.getUTCMonth() + 1 !== Number(month)
      || date.getUTCDate() !== Number(day)) return null;
  return date.toISOString().slice(0, 10);
}

export function policyDeadlines({ period, source, example }) {
  if (example || typeof period !== "string") return [];
  const dates = new Map();
  const lines = period.trim().split(/\r?\n|[,;]/).map(line => line.trim());
  for (const [index, line] of lines.entries()) {
    const range = line.match(/^([\d./-]+)\s*[~∼～]\s*([\d./-]+)$/);
    const until = line.match(/^([\d./-]+)\s*까지$/);
    const end = calendarDate(range?.[2] ?? until?.[1] ?? "");
    if (!end) continue;
    if (range) {
      const start = calendarDate(range[1]);
      if (!start || start > end) continue;
    }
    if (!dates.has(end)) dates.set(end, new Set());
    const label = lines[index - 1];
    if (source === "lh" && label && !/[~∼～]/.test(label)) dates.get(end).add(label);
  }
  return Array.from(dates, ([date, labels]) => ({ date, label: [...labels].join(" · ") }))
    .sort((left, right) => left.date.localeCompare(right.date));
}

export function filterPolicies(items, { keyword = "", region = "전체 지역", source = "전체 기관", status = "전체 상태", category = "전체", savedOnly = false, saved = [], sort = "updated" } = {}) {
  const terms = keyword.toLocaleLowerCase("ko").split(/\s+/).filter(Boolean);
  return items.filter((item) => {
    const targetRegion = item.region || "";
    const text = [item.title, item.organization, item.description, item.benefit, item.eligibility, item.category, item.region].join(" ").toLocaleLowerCase("ko");
    return terms.every((term) => text.includes(term))
      && (category === "전체" || item.category === category)
      && (region === "전체 지역" || targetRegion === "전국" || targetRegion.includes(region) || (regionAliases[region] && targetRegion.includes(regionAliases[region])) || (region === "전북" && targetRegion.includes("전북특별자치도")))
      && (source === "전체 기관" || item.source === source)
      && (status === "전체 상태" || item.status === status)
      && (!savedOnly || saved.includes(item.id));
  }).sort((a, b) => sort === "title" ? a.title.localeCompare(b.title, "ko") : (b.updatedAt || b.publishedAt || "").localeCompare(a.updatedAt || a.publishedAt || "") || a.title.localeCompare(b.title, "ko"));
}
