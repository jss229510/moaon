const privatePattern = /성명|생년|주소|소재지|계좌|연락처|서명|날인|인감|전화|주민등록번호|여권번호|등록번호|사업자|예금주|수취인|명의자|이름|임대인[:：]|임차인[:：]|[가-힣]+(?:로|길)\d+|\d+동\d+호|@|https?:|가상(?:임대|임차)|[0-9]{2,}[-.][0-9]{2,}[-.][0-9]{3,}/i;
export function sensitive(s) {
  const t = s.normalize("NFKC").replace(/\s/g, "");
  return privatePattern.test(t) || /\d{7}/.test(t.replace(/(?:\d{1,3},)+\d{3}(?=원|[)]|$)/g, "").replace(/\D/g, ""))
    || /(?:임대인|임차인|중개사)[가-힣]{2,4}(?:님|씨|에게|의|과|와)/.test(t);
}
