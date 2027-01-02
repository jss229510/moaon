import { apiRequest } from "../../utils/apiClient.js";
import { filesPath } from "./documentReview.js";

const terms = {
  보증금: /보증금|전세금/,
  월세: /월세|월차임|차임/,
  계약기간: /계약기간|임대차기간|임대기간|기간|만료일|종료일|시작일/,
  수리: /수리|수선|보수비/,
  특약: /특약/,
  관리비: /관리비/,
  갱신: /갱신|연장/,
  해지: /해지|중도해약/,
  원상복구: /원상복구|원상회복/,
};
const compact = text => text.normalize("NFKC").replace(/\s+/g, "");

// 저장된 결과를 읽는 요청만 처리한다. 새 분석, 서류 분류, 정책 검색은 기존 경로를 사용한다.
export function leaseQuestion(text, previous = null, exclusions = []) {
  const query = compact(text);
  if (/재분석|(?:다시|새로)(?:분석|검토)(?!결과)|위험분석|분류결과|준비율|등기부|건축물대장|매물|정책|월세지원|대출추천/.test(query)) return null;
  const lease = /계약서|임대차계약|전세계약|월세계약/.test(query);
  const result = /(?:분석|검토|요약)(?:한|된|했던|해둔|해놓은)?(?:내용|결과|내역|거|것)|계약서결과|분석값|분석본|요약본/.test(query);
  const subject = query.replace(/(?:월세|전세)계약서?/g, "계약서");
  const omitted = new Set(previous && !lease ? previous.excluded : exclusions);
  const focus = [];
  for (const [name, pattern] of Object.entries(terms)) {
    const found = subject.match(pattern);
    if (!found) continue;
    const tail = subject.slice(found.index + found[0].length);
    if (/^(?:은|는|을|를)?(?:빼고|제외|말고)/.test(tail)) omitted.add(name);
    else focus.push(name);
  }
  const caution = /주의|유의|위험|확인할|조심|문제점|체크할/.test(query);
  const detail = focus.length > 0 || caution;
  const followUp = previous && !/다른계약|다른임대차|새계약/.test(query) && (
    !lease && (detail || result || /전체|다시보여/.test(query)) ||
    lease && detail && /얼마|언제|뭐야|알려|보여|설명/.test(query));
  if (!followUp && !(lease && (result || /요약(?:해|을|좀|보여|알려)|쉽게설명/.test(query)
    || detail && /얼마|언제|뭐야|알려|보여|설명/.test(query)))) return null;
  return { text, focus, caution, excluded: [...omitted], followUp: Boolean(followUp) };
}

export function savedSummary(fileId, signal, excluded = []) {
  const query = new URLSearchParams();
  for (const topic of excluded) query.append("exclude", topic);
  return apiRequest(filesPath + "/" + encodeURIComponent(fileId) + "/analysis" + (query.size ? "?" + query : ""),
    { signal, cache: "no-store" });
}

export function leaseOptions(files) {
  const leases = files.filter(({ fileId, progress: p }) => fileId && p?.documentTypeCode === "LEASE_CONTRACT"
    && p.stage === "CONTRACT" && p.itemId === "2" && p.detailedAnalysisAllowed === true
    && p.ocrStatus === "COMPLETED" && p.classificationStatus === "COMPLETED");
  const ready = leases.filter(file => file.progress.analysisStatus === "COMPLETED")
    .map(({ fileId, originalName, createdAt }) => ({ fileId, originalName, createdAt }));
  if (ready.length) return { ready };
  const states = leases.map(file => file.progress.analysisStatus);
  if (states.includes("PROCESSING")) return { message: "임대차계약서를 분석하고 있어요. 완료된 뒤 다시 물어봐 주세요." };
  if (states.includes("FAILED")) return { message: "임대차계약서 분석에 실패해 저장된 결과가 없어요. 계약서 검토에서 다시 시도해 주세요." };
  if (leases.length) return { message: "임대차계약서 판독과 분류는 끝났지만 아직 저장된 상세 분석 결과가 없어요. 계약 단계에서 ‘계약서 요약’을 눌러 주세요." };
  return { message: "아직 조회할 수 있는 임대차계약서 분석 결과가 없어요. 계약서 검토에서 임대차계약서를 올리고 계약 단계에 연결해 주세요. 직접 체크만 한 서류에는 분석 결과가 없어요." };
}

function valueOf(value) {
  if (typeof value === "number" && Number.isFinite(value)) return value.toLocaleString("ko-KR");
  return typeof value === "string" ? value.trim() : "";
}

// 설명에만 쉬운 말을 덧붙이고, 인용한 문구는 그대로 보존한다.
function plainKorean(text) {
  return text.replace(/임대인(?!\s*\()/g, "임대인(집을 빌려주는 사람)")
    .replace(/임차인(?!\s*\()/g, "임차인(집을 빌리는 사람)")
    .replace(/원상회복(?!\s*\()/g, "원상회복(원래 상태로 되돌리기)")
    .replace(/특약(?!사항|\s*\()/g, "특약(따로 정한 조건)");
}

// 금액 단위를 추측하거나 OCR 예상값으로 빈칸을 채우지 않는다.
export function explainLease(result, question) {
  const { focus, caution, excluded } = question;
  const omitted = [...excluded, ...(Array.isArray(result?.excludedFields) ? result.excludedFields : [])]
    .filter(topic => typeof topic === "string" && topic.trim());
  const matches = (text, topic) => Object.hasOwn(terms, topic)
    ? terms[topic].test(compact(text)) : compact(text).includes(compact(topic));
  const visible = text => !omitted.some(topic => matches(text, topic));
  const fields = [["보증금", "deposit"], ["월세", "monthlyRent"], ["계약기간", "period"]];
  const sentences = [];
  const missing = [];
  for (const [label, key] of fields) {
    if (caution || (focus.length && !focus.includes(label)) || !visible(label)) continue;
    const value = valueOf(result?.[key]).replace(new RegExp("^" + label + "(?:은|는)?[：:\\s]+"), "");
    if (!value) missing.push(label);
    else if (visible(value)) {
      const amount = key !== "period" && /^[\d,.]+$/.test(value) ? value + " (단위 미표기)" : value;
      sentences.push(label + (label === "월세" ? "는 " : "은 ") + amount + "입니다.");
    }
  }
  const summary = valueOf(result?.summary);
  if (summary && !caution) {
    const parts = focus.length ? summary.split(/(?<=[.!?])\s+|\n+/) : [summary];
    const selected = parts.filter(part => visible(part) && (!focus.length || focus.some(topic => matches(part, topic))));
    if (selected.length) sentences.unshift(plainKorean(selected.join(" ")));
  }
  const notes = [];
  function note(message, evidence) {
    const text = [message, evidence].join(" ");
    if (!message || !visible(text) || (focus.length && !focus.some(topic => matches(text, topic)))) return;
    notes.push({ message: plainKorean(message), evidence });
  }
  for (const key of ["warnings", "checks"]) {
    if (!Array.isArray(result?.[key])) continue;
    for (const item of result[key]) {
      note(valueOf(typeof item === "string" ? item : item?.message), valueOf(item?.evidence));
    }
  }
  const revision = valueOf(result?.revision);
  if (revision && !caution) note("수정 요청 검토 결과는 ‘" + revision + "’입니다.", valueOf(result.revisionEvidence));
  if (!sentences.length && !notes.length) {
    sentences.push("저장된 분석 결과에서 " + (focus.length || caution ? "요청하신 내용" : "설명할 수 있는 항목") + "을 찾지 못했어요. 원문을 확인해 주세요.");
  } else if (missing.length) {
    sentences.push("별도 항목으로 저장되지 않은 값은 " + missing.join(", ") + "입니다.");
  }
  return { sentences, notes };
}
