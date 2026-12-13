// 이름이 같은 매물(예: "광안동 넓은 1.5룸 · 오피스텔" 2곳)을 구분할 수 있게 이름 뒤에 다른 값을 붙인다.
// 같은 이름끼리 월세 → 전용 면적 → 보증금 순으로 모두 다른 값을 찾아 쓰고, 그래도 같으면 번호를 붙인다.
// 금액은 만 원, 면적은 ㎡ 단위(매물 검색 매물과 집 비교 매물이 같은 필드를 쓴다).

const numberFormat = new Intl.NumberFormat("ko-KR", { maximumFractionDigits: 1 });
const known = value => value != null && value !== "" && Number.isFinite(Number(value));

const features = [
  item => (known(item.rent) && Number(item.rent) > 0 ? "월세 " + numberFormat.format(Number(item.rent)) + "만" : null),
  item => (known(item.area) ? numberFormat.format(Number(item.area)) + "㎡" : null),
  item => (known(item.deposit) ? "보증금 " + numberFormat.format(Number(item.deposit)) + "만" : null),
];

/** items의 title이 겹치면 겹치는 것만 "이름 (구분값)"으로 바꾼 새 배열을 돌려준다. 겹치지 않으면 그대로. */
export function distinctTitles(items = []) {
  const groups = new Map();
  items.forEach((item, index) => {
    const title = String(item?.title ?? "").trim();
    groups.set(title, [...(groups.get(title) ?? []), index]);
  });
  const titles = items.map(item => item?.title);
  for (const [title, indexes] of groups) {
    if (indexes.length < 2) continue;
    const feature = features.find(valueOf => {
      const values = indexes.map(index => valueOf(items[index]));
      return values.every(Boolean) && new Set(values).size === values.length;
    });
    indexes.forEach((index, order) => {
      titles[index] = title + " (" + (feature ? feature(items[index]) : "매물 " + (order + 1)) + ")";
    });
  }
  return items.map((item, index) => (titles[index] === item?.title ? item : { ...item, title: titles[index] }));
}
