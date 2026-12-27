// 기존 관심 매물과 사용자 수정 내용을 유지하면서 새 매물만 남은 자리에 담는다.
export function mergeRankedHomes(group, incoming, limit) {
  const existing = Array.isArray(group?.homes) ? group.homes : [];
  const known = new Set(existing.map(home => home.id));
  const added = [];
  let skipped = 0;
  for (const home of incoming) {
    if (!home?.id || known.has(home.id)) continue;
    known.add(home.id);
    if (existing.length + added.length < limit) added.push(home);
    else skipped += 1;
  }
  return { group: { ...group, homes: [...existing, ...added] }, skipped };
}
