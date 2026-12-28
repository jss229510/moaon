// Observed text only. A mention is not a finding about current rights or compliance.
// Preserve repeated amounts and cancellations; never sum, infer absence or copy free text.
const rights = /소유권이전|소유권보존|가압류|압류|가처분|강제경매개시결정|임의경매개시결정|근저당권설정|전세권설정|임차권등기|신탁등기|설정등기말소|등기말소|말소등기|채권최고액(?:[:：]?(?:금)?(?:[1-9]\d{0,2}(?:,\d{3}){1,3}|[1-9]\d{3,11})원)?/gu;
const building = /위반건축물(?:표시해제|지정|해제)?|시정완료|무단(?:증축|대수선|용도변경)|주용도|건축면적|전유부분|건축물현황|사용승인일|제[12]종근린생활시설|근린생활시설|단독주택|공동주택|다가구주택|다세대주택|다중주택|연립주택|아파트|오피스텔|업무시설|숙박시설/gu;

export function propertyText(pages, classification) {
  if (classification.needsReview) return [];
  const pattern=classification.documentTypeCode==="REAL_ESTATE_REGISTER" ? rights :
    classification.documentTypeCode==="BUILDING_REGISTER" ? building : null;
  if(!pattern)return [];
  const observations=[];
  for(const [index,page] of pages.entries()) {
    for(const [line,raw] of page.split("\n").entries()){
      const text=raw.normalize("NFKC").replace(/\s+/g,"");
      for(const [match] of text.matchAll(pattern)){
        observations.push({page:index+1,line:line+1,text:match});
        if(observations.length>=500)return observations;
      }
    }
  }
  return observations;
}
