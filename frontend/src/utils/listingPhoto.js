// 매물 정보에서 화면에 쓸 수 있는 사진 주소 하나를 고릅니다. 사진이 없으면 빈 문자열을 돌려줍니다.
export function listingPhoto(listing) {
  return [listing?.image, listing?.imageUrl, listing?.photo, listing?.photos?.[0], listing?.images?.[0]]
    .find((value) => typeof value === "string" && /^(https?:|data:image\/|\/)/.test(value)) ?? "";
}
