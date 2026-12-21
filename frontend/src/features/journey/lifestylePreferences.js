// 마루 동네 찾기에서 고른 생활환경 선호(편의점·공원 등)를 집 비교하기의 매물별 비교로 이어 준다.
// 매물 좌표 기준으로 카카오 장소 검색에서 가장 가까운 곳을 찾고, 도보 시간은 직선거리 추정치(estimateTravel)를 쓴다.

const SEARCH_RADIUS = 1500;

// 마루 선호 키 → 카카오 장소 검색 조건. 밤길·대기질처럼 매물 단위로 찾을 수 없는 항목은 없다.
const lifestyleSearch = {
  CONVENIENCE_STORE: { label: "편의점", category: "CS2" },
  PHARMACY: { label: "약국", category: "PM9" },
  CLINIC: { label: "병원·의원", category: "HP8" },
  GROCERY_STORE: { label: "마트·슈퍼", keywords: ["마트", "슈퍼마켓"] },
  HOUSEHOLD_GOODS_STORE: { label: "생활용품점", keyword: "다이소" },
  LAUNDROMAT: { label: "코인세탁소", keywords: ["코인세탁소", "셀프빨래방"] },
  PC_BANG: {
    label: "PC방", keyword: "PC방",
    matchesPlace: place => (place.category_name ?? "").split(">").map(part => part.trim()).includes("게임방,PC방")
      && /pc|피시|피씨/i.test(place.place_name ?? "") && !place.place_name.includes("오락실"),
  },
  PARK: {
    label: "공원·산책로", keywords: ["공원", "산책로"],
    matchesPlace: place => {
      const category = (place.category_name ?? "").split(">").at(-1).trim();
      return category.endsWith("공원") || category === "산책로";
    },
  },
  GYM: { label: "헬스장", keywords: ["헬스장", "피트니스"] },
  LIBRARY: { label: "도서관", keyword: "도서관" },
  CULTURAL_FACILITY: { label: "문화시설", category: "CT1" },
  CAFE: { label: "카페", category: "CE7" },
  RESTAURANT: { label: "음식점", category: "FD6" },
  STATION_ACCESS: { label: "지하철역", category: "SW8" },
};

/** 비교에 쓸 수 있는 선호만 순서대로 남긴다. preferences: [{ key, label }] */
export function comparablePreferences(preferences = []) {
  const seen = new Set();
  return preferences.filter(item => item?.key && lifestyleSearch[item.key] && !seen.has(item.key) && seen.add(item.key))
    .map(item => ({ key: item.key, label: item.label || lifestyleSearch[item.key].label }));
}

/** 같은 선호 목록인지 확인하는 키. 선호가 바뀌면 매물 주변 시설을 다시 찾는다. */
export function preferencesKey(preferences = []) {
  return comparablePreferences(preferences).map(item => item.key).join(",");
}

/** fetchNearbyFacilities에 넘길 검색 조건 */
export function lifestyleTypes(preferences = []) {
  return comparablePreferences(preferences).map(({ key, label }) => {
    const { label: _, ...search } = lifestyleSearch[key];
    return { key, label, radius: SEARCH_RADIUS, ...search };
  });
}

/** 검색 결과 → 매물에 저장할 [{ key, name, walk }] (못 찾으면 name·walk가 null) */
export function lifestyleFromFacilities(results = []) {
  return results.map(({ key, place }) => ({ key, name: place?.name ?? null, walk: place?.walk ?? null }));
}
