// 매물 검색 지도에서 고른 매물을 집 비교하기의 매물 형식으로 바꾼다.
// 지도 매물에는 중개수수료·이사비가 없으므로 비워 두고(정보 없음), 집 비교에서 "정보 수정"으로 채운다.

/** "역삼역 2호선" → "역삼역". 역 이름 뒤에 붙은 노선명을 뗀다. */
export function stationNameOf(placeName) {
  if (!placeName) return null;
  const match = placeName.trim().match(/^(.+?역)(\s|$)/);
  return match ? match[1] : placeName.trim();
}

/**
 * @param listing 매물 검색의 매물 (deposit·rent·maintenance·area는 만 원·㎡ 단위)
 * @param facilities 매물 검색이 불러온 주변 시설 목록 ([{ key: "subway", place: { name, walk } }, ...])
 */
export function listingToHome(listing, facilities = []) {
  const subway = facilities.find(item => item.key === "subway")?.place ?? null;
  return {
    id: listing.id,
    title: listing.title,
    url: "",
    source: "매물 검색",
    address: listing.buildingAddress ?? listing.location ?? "",
    deposit: listing.deposit ?? null,
    rent: listing.rent ?? null,
    maintenance: listing.maintenance ?? null,
    brokerFee: null,
    movingCost: null,
    stationName: subway ? stationNameOf(subway.name) : null,
    stationMinutes: subway?.walk ?? null,
    area: listing.area ?? null,
    // 집 비교하기에서 생활선호 시설(편의점·공원 등)을 매물 기준으로 찾을 때 쓴다.
    lat: Number.isFinite(listing.lat) ? listing.lat : null,
    lng: Number.isFinite(listing.lng) ? listing.lng : null,
    available: "",
    question: "",
  };
}
