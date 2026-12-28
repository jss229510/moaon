// Classification only. Input is extracted text per page, never a path, checklist hint or label.
const specs = [
  ["REAL_ESTATE_REGISTER","등기부등본",/등기사항(?:전부|일부)증명서|부동산등기부등본|등기부등본/,
    ["표제부","갑구","을구","채권최고액"],["등기목적","순위번호","소유권에관한사항","권리자및기타사항","건물의표시","대지권의표시"]],
  ["BUILDING_REGISTER","건축물대장",/(?:일반|집합)?건축물대장(?!의기재|발급신청|열람신청)/,
    ["대지위치","주용도","건축면적"],["도로명주소","주구조","건축물현황","전유부분","공용부분","변동사항","연면적","가구수","호명칭","소유자현황","고유번호"]],
  ["LEASE_CONTRACT","임대차계약서",/(?:주택|부동산|아파트)?(?:표준)?임대차(?:표준)?계약서|(?:주택|부동산|아파트)(?:전세|월세)계약서/,
    ["임대인","임차인","보증금","차임","임대차 기간","특약사항"]],
  ["IDENTITY_DOCUMENT","신분 확인 서류",/주민등록증(?!발급신청)|(?:자동차)?운전면허증|대한민국여권|^여권(?=여권번호|성명|발급기관|발급일자|종류)/,
    ["주민등록증","운전면허증","여권","발급기관","발급일자"],["여권번호","발급일","기간만료일","면허번호","적성검사","발급일자","시장","구청장","군수"]],
  ["RESIDENT_REGISTRATION","주민등록등본",/주민등록(?:표)?등본/,
    ["세대주","세대원","세대주와의 관계","세대 구성 정보","전입일"]],
  ["FAMILY_CERTIFICATE","가족관계증명서",/가족관계증명서/,
    ["가족사항","본인","등록기준지"]],
  ["INCOME_CERTIFICATE","소득 증빙 서류",/소득금액증명(?:원)?|(?:근로소득|사업소득)?원천징수영수증/,
    ["귀속연도","소득금액","지급총액","원천징수세액"],["소득구분","귀속년도","총급여","종합소득세"]],
  ["EMPLOYMENT_CERTIFICATE","재직 증빙 서류",/재직증명서|재직확인서/,
    ["사업장","재직기간","재직증명서"],["입사일","근무기간","부서","직위","근무처"]],
  ["BANK_ACCOUNT_COPY","통장 사본",/통장사본|계좌사본|계좌개설확인서|통장표지출력/,
    ["예금주","계좌번호","은행명"]],
  ["NATIONAL_TAX_CERTIFICATE","국세 납세증명서",/(?:국세)?납세증명서|국세완납증명서/,
    ["국세","세무서장","증명서의 유효기간"],["국세징수법","세무서"]],
  ["LOCAL_TAX_CERTIFICATE","지방세 납세증명서",/지방세(?:납세|완납)증명서/,
    ["지방세","지방자치단체","증명서의 유효기간"],["지방세징수법","과세관청"]],
  ["PRIOR_LEASE_RECORD","선순위 임대차 정보",/선순위임대차정보|임대차정보제공(?:내역)?|확정일자부여현황/,
    ["임대차 정보제공","확정일자","보증금"],["차임","임대차기간","임대차목적물"]],
  ["BROKER_DISCLOSURE_FORM","중개대상물 확인·설명서",/중개대상물확인(?:및)?설명서/,
    ["대상물 기본사항","개업공인중개사"],["중개보수","대상물건","공인중개사법"]],
  ["BROKER_GUARANTEE_CERTIFICATE","공제증서",/공제증서|공제가입증명서/,
    ["공제가입자","공제기간","공제금액"]],
  ["TRANSFER_RECEIPT","이체확인증",/(?:이체|송금)(?:결과|거래)?확인(?:증|서)/,
    ["이체금액","수취인","거래일시","이체결과"],["보낸금액","송금액","입금계좌","출금계좌","받는분","이체일시"]],
  ["MOVE_IN_CONFIRMATION","전입신고 완료 확인",/전입신고(?:완료|처리결과|확인|민원처리)/,
    ["전입신고","처리상태","처리일"],["처리완료","신고일자"]],
  ["FIXED_DATE_RECORD","확정일자 확인",/확정일자(?:확인|부여확인|부여증명|부여내역|발급확인)/,
    ["확정일자","부여일","부여번호"]],
  ["LEASE_REPORT_CERTIFICATE","임대차 신고필증",/(?:주택)?임대차(?:계약)?신고필증/,
    ["신고번호","신고일","계약기간"]]
];

const normalize = s => s.normalize("NFKC").replace(/[\s\p{P}\p{Cf}·ㆍ|]/gu,"");
const analysis = {REAL_ESTATE_REGISTER:"PRE_CONTRACT",BUILDING_REGISTER:"PRE_CONTRACT",LEASE_CONTRACT:"CONTRACT"};
export const types = specs.map(([code])=>code);

function identify(text) {
  const lines = text.split(/\r?\n/).map(normalize).filter(Boolean);
  const body = lines.join("");
  const head = body.slice(0,320);
  const results = [];
  for (const [code,name,pattern,allowed,extra=[]] of specs) {
    // A heading in a list of required attachments is not itself a document.
    let title = head.match(pattern)?.[0];
    // Damaged title glyphs need independent register structure, not the title alone.
    if (!title && code==="REAL_ESTATE_REGISTER" && /집합건물|토지|건물/.test(head)
        && extra.filter(k=>body.includes(k)).length>=2) {
      title = head.match(/등기사항[전일][가-힣ᄀ-ᇿ^]{0,6}명서/)?.[0];
    }
    if (!title && code==="BUILDING_REGISTER" && /건축물현황|소유자현황/.test(body)
        && extra.filter(k=>body.includes(k)).length>=3 && allowed.some(k=>body.includes(k))) {
      title = head.match(/건축물대장의기재및관리등에관한규칙/)?.[0];
    }
    if (!title) continue;
    const at = head.indexOf(title);
    const prefix = head.slice(0,at);
    if (/첨부서류|구비서류|제출서류|준비물|체크리스트|발급안내/.test(prefix)) continue;
    if (/^(?:발급신청서|신청서|발급안내|제출안내|작성방법|발급방법|확인방법|보는법|사본(?:을|제출)|제출필요|확인결과|을확인|를확인)/.test(head.slice(at+title.length))) continue;
    if (code==="NATIONAL_TAX_CERTIFICATE" &&
        (prefix.endsWith("지방세") || !/세무서|국세/.test(body))) continue;
    if (code==="RESIDENT_REGISTRATION" && head.includes("초본")) continue;
    if (code==="MOVE_IN_CONFIRMATION" && (!/처리완료|신고완료|처리상태완료|처리결과완료/.test(body) ||
        /처리중|미처리|반려|취소|접수대기/.test(body))) continue;
    if (code==="REAL_ESTATE_REGISTER" && /법인등기|주식회사등기|회사성립연월일|법인등록번호상호/.test(head)) continue;
    // Do not count a title as its own corroborating evidence.
    const content = body.slice(0,at)+body.slice(at+title.length);
    const labels = allowed.filter(k=>content.includes(normalize(k)));
    const other = extra.filter(k=>content.includes(k));
    const hasStructure = other.length>=2;
    if (!labels.length && !hasStructure) continue;
    // The heading is not a second signal. Return its permitted label only after corroboration.
    for (const k of allowed) if (title.includes(normalize(k)) && !labels.includes(k)) labels.push(k);
    if (code==="LEASE_CONTRACT" && labels.length<2) continue;
    if (code==="REAL_ESTATE_REGISTER" && !labels.some(k=>k!=="표제부") && !other.length) continue;
    if (code==="BUILDING_REGISTER" && !labels.length && !/일반건축물대장|집합건축물대장|건축물대장총괄표제부/.test(head)) continue;
    if (code==="IDENTITY_DOCUMENT" && !labels.some(x=>x.startsWith("발급")) && !hasStructure) continue;
    if (code==="FAMILY_CERTIFICATE" && labels.length===1 && labels[0]==="본인") continue;
    results.push({code,name,labels,other});
  }
  return results;
}

function review(reason) {
  return {documentTypeCode:"UNKNOWN",documentName:null,classificationEvidence:[],
    needsReview:true,reviewReason:reason,analysisStage:null,canMapToCurrentDto:false};
}

export function classify(pages) {
  if (!Array.isArray(pages) || !pages.length || pages.some(p=>typeof p!=="string" || !p.trim()))
    return review("판독되지 않은 페이지");
  const hits = pages.map(identify);
  const codes = new Set(hits.flat().map(x=>x.code));
  if (codes.size>1) return review("여러 종류의 서류가 감지됨");
  if (!hits[0].length) return review("첫 페이지 분류 근거 부족");
  const {code,name} = hits[0][0];
  const labels = [...new Set(hits.flat().flatMap(x=>x.labels))];
  return {documentTypeCode:code,documentName:name,classificationEvidence:labels,
    layoutEvidence:[...new Set(hits.flat().flatMap(x=>x.other))],
    needsReview:!labels.length,reviewReason:labels.length?null:"서버 분류에 필요한 항목명 미확인",
    analysisStage:labels.length?(analysis[code]??null):null,
    canMapToCurrentDto:labels.length>0};
}

// Only a matching checklist context can make a classified document an analysis candidate.
export function eligible(result,stage,itemId) {
  const target={LEASE_CONTRACT:"2",BUILDING_REGISTER:"building",REAL_ESTATE_REGISTER:"registry"};
  return !result.needsReview && result.canMapToCurrentDto && !!result.analysisStage && result.analysisStage===stage &&
    target[result.documentTypeCode]===String(itemId);
}
