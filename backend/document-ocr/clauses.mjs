import {sensitive} from "./privacy.mjs";

const clauseTopics = /주차|공과금|관리비|수리|비용|반려|해지|청소|보증금|차임|퇴거|부담|협의|금지|실비|월세|납부/;

function privateClause(text) {
  // Mark grammatical boundaries only in the string passed to the privacy check.
  // The source, returned clause and PDF redaction policy use the original words.
  const probe = text
    .replace(/(임대인|임차인)의(?=동의를(?:받|얻|구|요청))/gu, "$1·의")
    .replace(/(주차비|이용료|관리비|사용료)로(?=[1-9]\d{0,2}(?:,\d{3})+원(?:을|씩|이|의|에))/gu, "$1·");
  return sensitive(probe);
}

export function numbered(line, raster=false) {
  const text = line.normalize("NFKC").replace(/^\s*※\s*기\s*타\s*/, "").trim();
  if (!/^\d{1,2}[.)]/u.test(text)) return [];

  // Keep identifiers, decimals and sub-numbering inside the same privacy check.
  const parts = text.split(/(?:\s+|(?<=[다함음]\.))(?=\d{1,2}[.)]\s*[가-힣])/u);
  const result = [];
  for (const part of parts) {
    // Table edges can leave an isolated glyph after the final full stop.
    const clean = raster ? part.replace(/([다함음]\s*\.)\s*[:{!。]$/u, "$1") : part;
    const compact = clean.replace(/\s/g, "");
    if (/[□☐]|원정|입금계좌|관리비의항목/u.test(compact) || privateClause(compact)) continue;
    const sentence = /[다함음][.。]?[。]?$/u.test(compact);
    const relevant = clauseTopics.test(compact) && !/사용료|일반관리비|기타관리비/u.test(compact);
    if (sentence || relevant) result.push(clean);
  }
  return result;
}
