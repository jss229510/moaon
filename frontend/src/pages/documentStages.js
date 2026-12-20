// 숫자 0~4는 기존 서류함이 저장하는 유형 값이다. 화면 순서와 분리한다.
export const stages = [
  {
    step: "계약 전",
    title: "계약 전 안전 확인",
    items: [
      ["registry", "등기부등본"],
      ["building", "건축물대장"],
      ["landlord", "임대인 신분 확인"],
      ["tax", "국세·지방세 납세증명서"],
      ["priorLeases", "선순위 임대차 정보"],
    ],
  },
  {
    step: "계약 시",
    title: "계약 체결",
    items: [
      [0, "신분 확인"],
      [2, "임대차계약서"],
      ["brokerReport", "중개대상물 확인·설명서"],
      ["guarantee", "공제증서"],
      ["depositTransfer", "계약금 이체확인증"],
    ],
  },
  {
    step: "계약 후",
    title: "입주 및 계약 후",
    items: [
      ["balanceTransfer", "잔금 이체확인증"],
      ["moveIn", "전입신고 완료 확인"],
      ["fixedDate", "확정일자 확인"],
      ["leaseReport", "임대차 신고필증"],
    ],
  },
  {
    step: "맞춤정책",
    title: "대출·청년 주거지원",
    optional: true,
    items: [
      [1, "주민등록등본"],
      ["family", "가족관계증명서"],
      [3, "소득 증빙 서류"],
      ["employment", "재직 증빙 서류"],
      [4, "통장 사본"],
      ["rentTransfer", "월세 이체확인증"],
    ],
  },
];

// 신분증 분류만으로 명의자를 알 수 없으므로 사용자가 확인한 경우에만 공유한다.
const identityItems = ["landlord", 0];

export function sharingCandidate(groups, sourceId) {
  if (!identityItems.includes(sourceId)) return null;
  const pair = groups.flatMap(({ step, items }) =>
    items.filter(item => identityItems.includes(item.id)).map(item => ({ ...item, step })));
  const source = pair.find(item => item.id === sourceId);
  const target = pair.find(item => item.id !== sourceId);
  return source && target && !target.checked ? { source, target } : null;
}

export function applySharing({ source, target, fileIds }, checks, fileTypes) {
  const nextChecks = { ...checks };
  const nextTypes = { ...fileTypes };
  if (fileIds.length) {
    for (const id of fileIds) nextTypes[id] = [source.id, target.id];
    delete nextChecks[target.id];
  } else {
    nextChecks[target.id] = true;
  }
  return { _checks: nextChecks, _fileTypes: nextTypes };
}

const taxParts = [
  ["nationalTax", "국세 납세증명서"],
  ["localTax", "지방세 납세증명서"],
];

export function changePreparation(checks, id, value) {
  if (id !== "tax") return { ...checks, [id]: value };
  return { ...checks, nationalTax: value, localTax: value };
}

export function restoreChecks(saved) {
  if (!saved || typeof saved !== "object") return {};
  if (typeof saved.tax !== "boolean") return saved;
  const { tax, ...other } = saved;
  return { ...changePreparation({}, "tax", tax), ...other };
}

export function summarizeStages(files, targets, verified, checks = {}) {
  const groups = stages.map((stage) => {
    const items = stage.items.map(([id, name]) => {
      if (id === "tax") {
        const parts = taxParts.map(([partId, partName]) => {
          const count = files.filter(file => targets[file.fileId] === partId).length;
          return { id: partId, name: partName, count, checked: checks[partId] ?? count > 0 };
        });
        // 이전 통합 항목에 올린 파일의 세목은 추정할 수 없다.
        const legacyCount = files.filter(file => targets[file.fileId] === id).length;
        return { id, name, parts, legacyCount, checked: parts.every(part => part.checked) };
      }
      const linked = files.filter(({ fileId }) => {
        const target = targets[fileId] ?? verified[fileId];
        return Array.isArray(target) ? target.includes(id) : target === id;
      });
      return {
        id, name, count: linked.length,
        checked: typeof checks[id] === "boolean" ? checks[id] : linked.length > 0,
        classified: linked.some(({ fileId }) => verified[fileId] === id),
        mismatch: linked.some(({ fileId }) => verified[fileId] != null && verified[fileId] !== id
          && !(id === "landlord" && verified[fileId] === 0)),
      };
    });
    return { ...stage, items, completed: items.filter((item) => item.checked).length };
  });
  const total = groups.reduce((sum, group) => sum + group.items.length, 0);
  const completed = groups.reduce((sum, group) => sum + group.completed, 0);
  return { groups, total, completed };
}
