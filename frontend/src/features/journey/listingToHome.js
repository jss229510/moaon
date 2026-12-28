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
    source: listing.sourceKind === "RENTAL_TRANSACTION" ? "최근 실거래 사례" : "예시 매물 · 매물 검색",
    sourceKind: listing.sourceKind === "RENTAL_TRANSACTION" ? "RENTAL_TRANSACTION" : "SAMPLE",
    ...(listing.sourceKind === "RENTAL_TRANSACTION" && {
      contractDate: listing.contractDate ?? null,
      contractType: listing.contractType ?? null,
      matchingTransactionCount: listing.matchingTransactionCount ?? null,
      reportedTransaction: { deposit: listing.deposit, rent: listing.rent, area: listing.area },
      rentalAnalysisKey: listing.rentalAnalysisKey ?? null,
      lifestyleScore: listing.lifestyleScore ?? null,
      lifestyleRank: listing.maruRank ?? null,
      lifestyleEvidence: (listing.lifestyleReasons ?? []).map(reason => ({
        key: reason.key, label: reason.label, name: reason.name ?? null,
        minutes: reason.minutes ?? null, target: reason.target ?? null,
        score: reason.score ?? null, includedInScore: Boolean(reason.includedInScore),
      })),
      lifestyle: (listing.lifestyleReasons ?? []).map(reason => ({ key: reason.key, name: reason.name ?? null, walk: reason.minutes ?? null })),
    }),
    lease: listing.lease ?? null,
    buildingType: listing.buildingType ?? null,
    roomType: listing.roomType ?? null,
    estimatedRoomType: listing.estimatedRoomType ?? null,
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

export function rentalCaseNote(home) {
  if (home.sourceKind !== "RENTAL_TRANSACTION") return home.source ?? "";
  const reported = home.reportedTransaction;
  const edited = reported && ["deposit", "rent", "area"].some(key => reported[key] !== home[key]);
  const date = home.contractDate ? `${home.contractDate} 계약` : "계약일 미확인";
  return `최근 실거래 사례 · ${date} · 현재 입주 가능 여부 미확인${edited ? " · 가격 또는 면적 직접 수정" : ""}`;
}

// 직접 등록한 집과 실거래 사례는 정책을 검토할 수 있다. 예시 데이터는 체험 화면에서만 쓴다.
export function canReviewHousingPolicy(sourceKind) {
  return sourceKind == null || sourceKind === "RENTAL_TRANSACTION";
}
