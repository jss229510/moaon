// Parse only the current line. A missing amount must never be defaulted to zero.
const krDigits="영일이삼사오육칠팔구";
const units={천:1000,백:100,십:10};
function groupValue(group) {
  if(!group || !/^(?:[일이삼사오육칠팔구]?천)?(?:[일이삼사오육칠팔구]?백)?(?:[일이삼사오육칠팔구]?십)?[일이삼사오육칠팔구]?$/.test(group)) return null;
  let n=0,d=0;
  for(const c of group) {
    if(c in units) {n+=(d||1)*units[c];d=0;}
    else d=krDigits.indexOf(c);
  }
  return n+d;
}
function koreanWon(word){
  if(word==="영")return 0;
  const m=/^(?:([^억만]+)억)?(?:([^억만]+)만)?([^억만]+)?$/.exec(word);
  if(!word || !m)return null;
  const parts=m.slice(1).map(p=>p?groupValue(p):0);
  if(parts.includes(null))return null;
  return parts[0]*1e8+parts[1]*1e4+parts[2];
}


// Accept a Korean amount with a damaged glyph only when the printed digits
// independently support it. Do not apply spelling substitutions to document text.
const confusions={벽:"백",심:"십",상:"삼",질:"칠"};
export function parseWord(text) {
  const normalized=text.replace(/[벽심상질]/g, c=>confusions[c]);
  return {value:koreanWon(normalized), repaired:normalized!==text};
}
function validWon(value) {
  return Number.isSafeInteger(value) && value>=0 && value<=999999999999 ? String(value) : null;
}
export function parseWon(input) {
  const body=input.normalize("NFKC").replace(/[\s_|ᅵ]/g,"")
    .split(/입금|계좌|매월|예금주|연락처|주민등록|전화|납부일/)[0]
    .replace(/^[.:：·]+/,"").replace(/^[금글름]/,"");
  if(!body||/[-+]\d/.test(body))return null;
  const match=body.match(/^([영일이삼사오육칠팔구십백천만억벽심상질]+)(?=원|[(\d,.\\₩]|$)/);
  const word=match?.[1]??"";
  const {value:kor,repaired}=parseWord(word);
  let tail=body.slice(word.length);
  if(/원정/.test(tail) && /원정[^0-9]*0?[\\₩]/.test(tail))
    tail=tail.replace(/^.*?원정[^0-9]*0?[\\₩]+/,"");
  const num=tail.match(/\d+(?:[.,]\d+)*/g)??[];
  if(!num.length)return repaired ? null : validWon(kor);
  if(num.length!==1)return null;
  const token=num[0], digits=token.replace(/[.,]/g,"");
  const before=tail.slice(0,tail.indexOf(token));
  const after=tail.slice(tail.indexOf(token)+token.length);
  const unit=/^만원/.test(after)?10000:1;
  if(unit===10000 && token.includes("."))return null;
  if(/^(천|백|십|억)원/.test(after))return null;
  const n=Number(digits)*unit;
  if(kor!==null){
    if(kor===n)return validWon(n);
    // A damaged boundary (missing opening bracket) can swallow a leading digit.
    // Only the complete Korean amount may supply it. Never prefix a digit by price range.
    if(before.includes("(") && !/[(][,.]$/.test(before))return null;
    const suffix=digits.replace(/^0(?=.{6,}$)/,"");
    if(unit===1 && suffix.length>=5 && String(kor).length===suffix.length+1 &&
       String(kor).endsWith(suffix) && !/원|[₩\\]/.test(before))
      return validWon(kor);
    return null;
  }
  // If the Korean side was unreadable, require an intact number boundary.
  if(word || /^[.,]/.test(before) || /[.,]$/.test(before))return null;
  if(/[가-힣]/.test(before) && !/[\\₩(]/.test(before))return null;
  if(!/^(?:0|[1-9]\d*|[1-9]\d{0,2}(?:[.,]\d{3})+)$/.test(token))return null;
  if(digits.length<4 && !/^만?원/.test(after) && !(token==="0" && before.endsWith("(") && after.startsWith(")")))return null;
  return validWon(n);
}
