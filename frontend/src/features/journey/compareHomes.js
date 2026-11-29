// 집 비교하기: 매물별 비교 지표(초기 필요 자금·월 고정 주거비·통근 거리·전용 면적)를 한 번에 계산하고,
// 같은 계산 결과로 추천 배지와 매물별 장점, 마루의 비교 요약 문구를 만든다.
// 금액 단위는 모두 "만 원". 값이 없으면(null/undefined/NaN) 0으로 보지 않고 "정보 없음"으로 다룬다.

const numberFormat = new Intl.NumberFormat("ko-KR", { maximumFractionDigits: 1 });
export const SQM_PER_PYEONG = 3.3058;

export const BADGE = {
  cost: "비용 우선 추천",
  commute: "통근 우선 추천",
  both: "비용·통근 모두 우선 추천",
};

const isMissing = value => value == null || value === "" || Number.isNaN(Number(value));
const valueOrNull = value => (isMissing(value) ? null : Number(value));
const round1 = value => Math.round(value * 10) / 10;

export function formatManwon(value) {
  return value == null ? "정보 없음" : numberFormat.format(value) + "만 원";
}

/** 항목 합계. 하나라도 비어 있으면 incomplete, 전부 비어 있으면 total = null */
function sumParts(parts) {
  const known = parts.filter(part => part.value != null);
  return {
    parts,
    total: known.length ? round1(known.reduce((sum, part) => sum + part.value, 0)) : null,
    incomplete: known.length < parts.length,
  };
}

/** 매물 1곳의 비교 지표 4개 */
export function homeMetrics(home) {
  // 예전에 저장한 매물은 중개·이사비가 한 칸(oneTime)이었다.
  const legacyOneTime = home.brokerFee == null && home.movingCost == null && home.oneTime != null;
  const initial = sumParts([
    { label: "보증금", value: valueOrNull(home.deposit) },
    ...(legacyOneTime
      ? [{ label: "중개·이사비", value: valueOrNull(home.oneTime) }]
      : [{ label: "중개수수료", value: valueOrNull(home.brokerFee) }, { label: "이사비", value: valueOrNull(home.movingCost) }]),
  ]);
  const monthly = sumParts([
    { label: "월세", value: valueOrNull(home.rent) },
    { label: "관리비", value: valueOrNull(home.maintenance) },
  ]);
  const stationName = typeof home.stationName === "string" && home.stationName.trim() ? home.stationName.trim() : null;
  const station = { name: stationName, minutes: valueOrNull(home.stationMinutes) };
  const sqm = valueOrNull(home.area);
  const area = { sqm, pyeong: sqm == null ? null : round1(sqm / SQM_PER_PYEONG) };
  return { initial, monthly, station, area };
}

export function formatBreakdown({ parts }) {
  return parts.map(part => `${part.label} ${formatManwon(part.value)}`).join(" + ");
}

export function formatStation({ name, minutes }) {
  if (!name && minutes == null) return "정보 없음";
  const label = name ? (name.endsWith("역") ? name : name + "역") : "가까운 역";
  return minutes == null ? `${label} · 도보 시간 정보 없음` : `${label} 도보 ${numberFormat.format(minutes)}분`;
}

export function formatArea({ sqm, pyeong }) {
  return sqm == null ? "정보 없음" : `${numberFormat.format(sqm)}㎡ (약 ${numberFormat.format(pyeong)}평)`;
}

// 마지막 글자의 받침 유무로 조사를 고른다. 영문·숫자는 읽는 소리 기준.
function hasFinalConsonant(word) {
  const last = word.trim().slice(-1);
  const code = last.charCodeAt(0);
  if (code >= 0xac00 && code <= 0xd7a3) return (code - 0xac00) % 28 !== 0;
  if (/[lmnr]/i.test(last)) return true;
  if (/[a-z]/i.test(last)) return false;
  if (/\d/.test(last)) return "013678".includes(last);
  return null;
}

export function withParticle(word, [consonant, vowel]) {
  const final = hasFinalConsonant(word);
  return word + (final == null ? `${consonant}(${vowel})` : final ? consonant : vowel);
}

const countWord = count => ["", "한", "두", "세", "네", "다섯"][count] ?? String(count);

/** 비교에 쓰는 값. 합계 항목이 하나라도 비면 비교하지 않는다. */
const comparable = {
  monthly: m => (m.monthly.incomplete ? null : m.monthly.total),
  initial: m => (m.initial.incomplete ? null : m.initial.total),
  station: m => m.station.minutes,
  area: m => m.area.sqm,
};

/**
 * 낮을수록(또는 높을수록) 좋은 값으로 1등을 찾는다.
 * - 값이 빠진 매물이 있으면 { status: "missing", missing: [...] }
 * - 1등이 여럿이면 { status: "tie", tied: [...] }
 * - 1등이 하나면 { status: "win", entry, runnerUp, gap }
 */
function rank(entries, valueOf, { lower = true } = {}) {
  const missing = entries.filter(entry => valueOf(entry) == null);
  if (missing.length) return { status: "missing", missing };
  const sorted = [...entries].sort((a, b) => (lower ? valueOf(a) - valueOf(b) : valueOf(b) - valueOf(a)));
  const best = valueOf(sorted[0]);
  const tied = sorted.filter(entry => valueOf(entry) === best);
  if (tied.length > 1) return { status: "tie", tied };
  return { status: "win", entry: sorted[0], runnerUp: sorted[1], gap: round1(Math.abs(best - valueOf(sorted[1]))) };
}

/** 비용 우선: 월 고정 주거비 최저. 최저가 여럿이면 그중 초기 필요 자금 최저. */
function rankCost(entries) {
  const byMonthly = rank(entries, entry => comparable.monthly(entry.metrics));
  if (byMonthly.status !== "tie") return { ...byMonthly, by: "monthly" };
  const byInitial = rank(byMonthly.tied, entry => comparable.initial(entry.metrics));
  if (byInitial.status === "win") return { ...byInitial, by: "initial", tiedMonthly: byMonthly.tied };
  return { status: "tie", tied: byMonthly.tied, by: "monthly" };
}

function nameList(entries) {
  return entries.map(entry => entry.home.title).join("·");
}

function tieSubject(tied, total) {
  return tied.length === total ? `${countWord(total)} 매물` : nameList(tied);
}

function missingNote(missing, what) {
  return `${withParticle(nameList(missing), ["은", "는"])} ${what} 정보가 없어 비교하지 못했어요. 정보를 입력하면 추천에 반영돼요.`;
}

/**
 * @param homes 비교 중인 매물 목록 (개수 제한 없음)
 * @returns { count, perHome: [{ home, metrics, badge, advantages }], summary, notes }
 */
export function compareHomes(homes = []) {
  const entries = homes.map(home => ({ home, metrics: homeMetrics(home) }));
  const count = entries.length;
  if (count < 2) {
    return {
      count,
      perHome: entries.map(entry => ({ ...entry, badge: null, advantages: [] })),
      summary: count === 1 ? "비교할 매물을 하나 더 추가해 보세요." : "",
      notes: [],
    };
  }
  const value = key => entry => comparable[key](entry.metrics);
  const cost = rankCost(entries);
  const commute = rank(entries, value("station"));
  const initial = rank(entries, value("initial"));
  const space = rank(entries, value("area"), { lower: false });
  const versus = runnerUp => (count === 2 ? `${runnerUp.home.title}보다` : `다음으로 좋은 ${runnerUp.home.title}보다`);
  const subject = entry => withParticle(entry.home.title, ["은", "는"]);

  const advantageOf = entry => {
    const lines = [];
    if (cost.status === "win" && cost.entry === entry) {
      lines.push(cost.by === "monthly"
        ? `${subject(entry)} 월 고정 주거비가 ${versus(cost.runnerUp)} 월 ${formatManwon(cost.gap)} 적어요`
        : `${subject(entry)} 월 고정 주거비는 같지만 초기 필요 자금이 ${versus(cost.runnerUp)} ${formatManwon(cost.gap)} 적어요`);
    }
    if (commute.status === "win" && commute.entry === entry) {
      lines.push(`${subject(entry)} ${formatStation(entry.metrics.station)}으로 ${versus(commute.runnerUp)} ${numberFormat.format(commute.gap)}분 더 가까워요`);
    }
    // 배지 항목이 아닌 장점은 1~2줄을 채울 때만 덧붙인다.
    if (lines.length < 2 && initial.status === "win" && initial.entry === entry && !(cost.by === "initial" && cost.entry === entry)) {
      lines.push(`${subject(entry)} 초기 필요 자금이 ${versus(initial.runnerUp)} ${formatManwon(initial.gap)} 적어요`);
    }
    if (lines.length < 2 && space.status === "win" && space.entry === entry) {
      lines.push(`${subject(entry)} 전용 면적이 ${versus(space.runnerUp)} ${numberFormat.format(space.gap)}㎡ 넓어요`);
    }
    return lines.slice(0, 2);
  };

  const costWinner = cost.status === "win" ? cost.entry : null;
  const commuteWinner = commute.status === "win" ? commute.entry : null;
  const badgeOf = entry => {
    const isCost = costWinner === entry;
    const isCommute = commuteWinner === entry;
    return isCost && isCommute ? BADGE.both : isCost ? BADGE.cost : isCommute ? BADGE.commute : null;
  };

  const notes = [];
  if (cost.status === "tie") notes.push(`${tieSubject(cost.tied, count)}의 비용이 비슷해요. 월 고정 주거비와 초기 필요 자금이 같아요.`);
  if (cost.status === "missing") notes.push(missingNote(cost.missing, "월 고정 주거비 일부"));
  if (cost.status === "win" && cost.by === "initial") notes.push(`${tieSubject(cost.tiedMonthly, count)}의 월 고정 주거비가 같아 초기 필요 자금으로 비교했어요.`);
  if (commute.status === "tie") notes.push(`${tieSubject(commute.tied, count)}의 역까지 거리가 비슷해요.`);
  if (commute.status === "missing") notes.push(missingNote(commute.missing, "역까지 도보 시간"));

  return {
    count,
    perHome: entries.map(entry => ({ ...entry, badge: badgeOf(entry), advantages: advantageOf(entry) })),
    summary: summarize(costWinner, commuteWinner, cost),
    notes,
  };
}

function summarize(costWinner, commuteWinner, cost) {
  const title = entry => entry.home.title;
  // "…적" 뒤에 "고"(이어 말할 때) 또는 "어요"(끝낼 때)를 붙인다.
  const costReason = cost.by === "initial"
    ? `초기 필요 자금이 ${formatManwon(cost.gap)} 적`
    : `월 고정 주거비가 월 ${formatManwon(cost.gap)} 적`;
  if (costWinner && commuteWinner && costWinner !== commuteWinner) {
    return `${withParticle(title(costWinner), ["은", "는"])} ${costReason}고, `
      + `${withParticle(title(commuteWinner), ["은", "는"])} ${formatStation(commuteWinner.metrics.station)}으로 역이 더 가까워요. `
      + `고정비를 아끼고 싶다면 ${title(costWinner)}, 출퇴근 편의가 중요하다면 ${withParticle(title(commuteWinner), ["을", "를"])} 추천해요.`;
  }
  if (costWinner && commuteWinner) {
    return `${withParticle(title(costWinner), ["이", "가"])} 비용과 역까지 거리 모두 유리해요. 계약 조건에 큰 문제가 없다면 먼저 검토해 보세요.`;
  }
  if (costWinner) return `${withParticle(title(costWinner), ["이", "가"])} ${costReason}어요.`;
  if (commuteWinner) return `${withParticle(title(commuteWinner), ["이", "가"])} ${formatStation(commuteWinner.metrics.station)}으로 역이 가장 가까워요.`;
  return "비용과 통근 거리 모두 뚜렷한 우열이 없어요. 아래 안내를 확인해 보세요.";
}
