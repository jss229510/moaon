import { generateListings } from "../data/mapListingData";
import { apiRequest } from "./apiClient";
import { snapListingsToBuildings } from "./snapListingsToBuildings";

// 매물을 불러온 뒤 핀을 주변 실제 주거용 건물 위치로 옮깁니다.
// 백엔드에 연결할 수 없으면 목업 매물을, 건물 검색에 실패하면 원래 좌표를 그대로 씁니다.
// 매물 검색 지도와 이사 여정(마루 추천 매물)이 같은 매물을 보도록 한곳에서 불러옵니다.
export function loadListings(location) {
  const parameters = new URLSearchParams({
    query: location.query,
    lat: String(location.lat),
    lng: String(location.lng),
    address: location.address || "",
    placeName: location.placeName || "",
  });
  return apiRequest(`/api/listings?${parameters}`)
    .then((value) => (Array.isArray(value) ? value : []))
    .catch(() => generateListings(location))
    .then((items) => snapListingsToBuildings(items, location).catch(() => items));
}
