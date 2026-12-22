import {parseWon,parseWord} from "./won.mjs";


// Only for a standard raster rent row. A broken prefix (V4b) or truncated
// digits may suggest a candidate, but the printed number must verify it.
export function verifiedRent(row,confirm){
  const m=/^[^가-힣0-9]*차임\(월세\)(?:금\d?|근)([일이삼사오육칠팔구십백천벽심상질]+만)([(.,]?[0-9.,/]+\)?)원정은매월/.exec(
    row.normalize("NFKC").replace(/[\s_|ᅵ]/g,""));
  if(!m)return null;
  const {value}=parseWord(m[1]);
  if(!value)return null;
  const price=String(value);
  const digits=m[2].replace(/\D/g,"");
  if(digits.length<5 || digits.length>price.length)return null;
  // All legible digits must occur in order. No substitution of a conflicting digit.
  let offset=0;
  for(const digit of digits){
    const index=price.indexOf(digit,offset);
    if(index<0)return null;
    offset=index+1;
  }
  return confirm(price) ? price : null;
}

// Only damaged headings on a standard raster lease. Require a neighbouring
// payment row and independent, exact Korean and grouped numeric amounts.
function recoverHeading(rows,i){
  const compact=s=>s.normalize("NFKC").replace(/[\s_|ᅵ]/gu,"").replace(/^[.·]+/u,"");
  const line=compact(rows[i]);
  const m=/^(보중금|\(정액인경무\)총액)금([일이삼사오육칠팔구십백천만억]{1,24})[ᆞ·]?원정(?:\(|0)[\\₩]([1-9]\d{0,2}(?:,\d{3}){1,3})\)$/u.exec(line);
  if(!m)return null;
  const deposit=m[1]==="보중금";
  if(deposit ? !/^계약금/.test(compact(rows[i+1]??""))
             : !/^차임\(월세\)/.test(compact(rows[i-1]??"")))return null;
  const number=m[3].replaceAll(",","");
  if(parseWord(m[2]).value!==Number(number))return null;
  return [deposit?"depositWon":"maintenanceFeeWon",number];
}

export function amountRow(line){
  const t=line.normalize("NFKC").replace(/[\s_|ᅵ]/g,"").replace(/^[^가-힣0-9]+/,"");
  const m=/^(보증금|차임(?:\(월세\))?|월세|관리비|[정객]액인경우\)?총액)/.exec(t);
  if(!m)return null;
  const key=m[1]==="보증금"?"depositWon":/^(월세|차임)/.test(m[1])?"monthlyRentWon":"maintenanceFeeWon";
  const part=t.slice(m[0].length);
  if(key==="maintenanceFeeWon" && /^의/.test(part))return null;
  return [key,parseWon(part)];
}

export function datesFrom(line) {
  const t=line.replace(/[\s_、。'“”|~·]/g,"");
  if(!/(임대차기간|계약기간|인도일로부터|임차인에게인도하고)/.test(t))return [];
  const result=[];
  for(const m of t.matchAll(/(20\d{2})[년./-](\d{1,2})[월./-](\d{1,2})(?!\d)/g)){
    const date=m[1]+"-"+m[2].padStart(2,"0")+"-"+m[3].padStart(2,"0");
    const d=new Date(date);
    if(!Number.isNaN(d.getTime()) && d.toISOString().startsWith(date))result.push(date);
  }
  return result;
}

// Read a single representation of each row. Do not fill missing amounts from
// another page, labels, other engine runs or the contract type.
export function leaseFields(rows,verifyRow,raster=false) {
  const values=new Map();
  const dates=[];
  function add(key,value){
    if(value===null)return;
    if(!values.has(key))values.set(key,new Set());
    values.get(key).add(value);
  }
  let previous="";
  for(const [i,text] of rows.entries()){
    const t=text.replace(/\s/g,"");
    if(/^\[?별지\d+|^계약갱신거절통지서/.test(t))break;
    const pair=amountRow(t) ?? (raster ? recoverHeading(rows,i) : null);
    if(pair){
      const [key,value]=pair;
      add(key,value===null && key==="monthlyRentWon" && verifyRow
        ? verifiedRent(text,price=>verifyRow(text,price)) : value);
    }
    if(/임대차기간|계약기간|인도일로부터/.test(t)){
      const span=/인도일로부터/.test(t) && /임대차기간.*임대인은/.test(previous) ? previous+t : t;
      const ds=datesFrom(span);
      if(ds.length===2 && ds[0]<ds[1])dates.push(ds);
    }
    previous=t;
  }
  if(dates.length===1){add("startDate",dates[0][0]);add("endDate",dates[0][1]);}
  return Object.fromEntries([...values].filter(([,set])=>set.size===1).map(([k,set])=>[k,[...set][0]]));
}
