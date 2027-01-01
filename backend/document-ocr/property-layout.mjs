// Positions are transient. Attach details only to a matching allowlisted observation.
const compact = s => s.normalize("NFKC").replace(/\s+/g,"");
const center = b => b.x+b.w/2;
function dateOf(s) {
  const m=/^((?:19|20)\d{2})[.년/-](\d{1,2})[.월/-](\d{1,2})[일.]?$/.exec(s);
  if(!m)return;
  const date=m[1]+"-"+m[2].padStart(2,"0")+"-"+m[3].padStart(2,"0");
  if(Number.isFinite(Date.parse(date)) && new Date(date).toISOString().startsWith(date))return date;
}

// Tesseract may split a heading into individual syllables. Use its full span.
function anchors(row,word) {
  const hits=[];
  for(let i=0;i<row.boxes.length;i++) {
    const first=row.boxes[i];
    let text="";
    for(let j=i;j<row.boxes.length && word.startsWith(text);j++) {
      const last=row.boxes[j];
      text+=last.s;
      if(text===word) {
        hits.push({x:first.x,w:last.x+last.w-first.x,h:first.h});
        break;
      }
    }
  }
  return hits;
}
function single(row,word) {
  const hits=anchors(row,word);
  if(hits.length===1)return hits[0];
}
function cell(row,left,right) {
  return row.boxes.filter(b=>center(b)>=left && center(b)<right)
    .map(b=>b.s).join("").replace(/^[|_ㅣ、]+|[|_ㅣ、]+$/gu,"");
}
function attach(r,text,detail) {
  const hits=r.observations.filter(o=>o.text===text);
  if(hits.length===1 && !hits[0].detail)hits[0].detail=detail;
}
function registryTable(rows,section,header) {
  const heads=["순위번호","등기목적","접수","등기원인","권리자"].map(k=>single(header,k));
  // PDF text layers often provide the final heading as a single text run.
  heads[4]??=single(header,"권리자및기타사항");
  if(heads.some((h,i)=>!h || (i && h.x<=heads[i-1].x)))return;
  const [r,p,d,c,other]=heads.map(center);
  const unit=p-r;
  const ranks=rows.map(row=>({row,rank:cell(row,r-unit/2,(r+p)/2)})).filter(a=>a.rank);
  if(ranks.length>500)return;
  for(const [index,{row,rank}] of ranks.entries()) {
    if(!/^[1-9]\d{0,3}$/.test(rank))continue;
    const prev=ranks[index-1]?.row.y??-Infinity, next=ranks[index+1]?.row.y??Infinity;
    const height=heads[0].h;
    // Use the gutter between neighbouring ranks and bound by the printed font height.
    const band=rows.filter(b=>Math.abs(b.y-row.y)<=2.25*height &&
      b.y>(prev+row.y)/2+height*.12 && b.y<(next+row.y)/2-height*.12);
    const purpose=band.map(b=>[b,cell(b,(r+p)/2,(p+d)/2)]).filter(([,s])=>s);
    const dates=band.map(b=>cell(b,(p+d)/2,(d+c)/2)).filter(s=>/\d{4}[.년/-]/.test(s));
    if(!purpose.length || dates.length!==1 || !dateOf(dates[0]))continue;
    const detail={section,rank:Number(rank),date:dateOf(dates[0])};
    const kind=purpose.map(([,s])=>s).join("");
    const cancel=/^([1-9]\d{0,3})번근저당권설정등기말소$/.exec(kind);
    if(section==="B" && cancel && Number(cancel[1])<detail.rank) {
      detail.targetRank=Number(cancel[1]);
      attach(purpose.at(-1)[0],"설정등기말소",detail);
      continue;
    }
    if(purpose.length!==1 || !(section==="A" ?
      /^(압류|가압류|소유권이전|소유권보존|강제경매개시결정|임의경매개시결정)$/ :
      /^근저당권설정$/).test(kind))continue;
    if(kind==="근저당권설정") {
      const prices=band.map(b=>cell(b,(c+other)/2,Infinity)).filter(s=>s.includes("채권최고액"));
      const m=prices.length===1 && /^채권최고액:?금?([1-9]\d{0,2}(?:,\d{3}){1,3}|[1-9]\d{3,11})원$/.exec(prices[0]);
      if(m)detail.maximumWon=Number(m[1].replaceAll(",",""));
    }
    const source=purpose[0][0];
    // The cause column sometimes repeats the exact purpose (e.g. 압류).
    if(source.observations.filter(o=>o.text===kind).length===2 && cell(source,(d+c)/2,(c+other)/2).startsWith(kind)) {
      source.observations.find(o=>o.text===kind).detail=detail;
    } else attach(source,kind,detail);
  }
}
function registry(rows) {
  let section,header,start;
  for(const [i,row] of rows.entries()) {
    const boundary=/갑구|을구|표제부|이하여백|순위번호/.test(row.s);
    if(!boundary)continue;
    if(header)registryTable(rows.slice(start,i),section,header);
    header=null;
    if(/갑구|을구|표제부|이하여백/.test(row.s)) {
      section=/갑구/.test(row.s) && !/을구/.test(row.s) ? "A" :
        /을구/.test(row.s) && !/갑구/.test(row.s) ? "B" : null;
    }
    if(section && row.s.includes("순위번호")) {header=row;start=i+1;}
  }
  if(header)registryTable(rows.slice(start),section,header);
}

function building(rows,page) {
  const title=rows.find(r=>/^(일반|집합)?건축물대장/.test(r.s));
  let history=[], historyEnd=0;
  for(const row of rows) {
    if(page===1 && title && row.s==="위반건축물" &&
       Math.abs(row.y-title.y)<5*title.boxes[0].h)attach(row,row.s,{event:"MARK"});
    const use=single(row,"주용도"), floors=single(row,"층수");
    if(use && floors && floors.x>use.x+use.w && single(row,"주구조")?.x<use.x) {
      const matches=[];
      for(const b of rows) {
        if(Math.abs(b.y-row.y)>use.h)continue;
        const value=cell(b,use.x+use.w,floors.x);
        if(/^(?:제[12]종)?근린생활시설$|^(?:단독주택|공동주택|다가구주택|다세대주택|다중주택|연립주택|아파트|오피스텔|업무시설|숙박시설)$/.test(value) && b.observations.some(o=>o.text===value))matches.push([b,value]);
      }
      if(matches.length===1)attach(...matches[0],{event:"MAIN_USE"});
    }
    if(row.s.includes("변동일")) {
      historyEnd=row.y+row.boxes[0].h*12;
      const dates=anchors(row,"변동일"), causes=anchors(row,"변동내용및원인");
      history=dates.length===causes.length ? dates.map((d,i)=>[center(d),center(causes[i])]) : [];
      continue;
    }
    if(row.y>historyEnd || !history.length || !/위반건축물/.test(row.s))continue;
    for(const [x,reason] of history) {
      if(reason<=x || (history.length>1 && history.some(([a,b])=>a>x && a<=reason)))continue;
      const date=dateOf(cell(row,x-(reason-x)/2,(x+reason)/2));
      const event=cell(row,(x+reason)/2,reason+(reason-x)/2);
      const token=/^위반건축물지정(?:\(무단(?:증축|대수선|용도변경)\))?$/.test(event) ?
        "위반건축물지정" : /^(?:시정완료로)?(위반건축물(?:표시)?해제)$/.exec(event)?.[1];
      if(date && token)attach(row,token,{event:token.endsWith("지정")?"DESIGNATE":"RELEASE",date});
    }
  }
}

export function enrichProperty(observations,pages,classification) {
  if(classification.needsReview || !observations.length)return;
  for(const [index,lines] of pages.entries()) {
    if(lines.length>5000 || lines.reduce((n,row)=>n+row.length,0)>20000)continue;
    const page=index+1;
    const rows=lines.map((parts,i)=>{
      const boxes=parts.flatMap(b=>b.words?.length ? b.words : [b]).map(b=>({...b,s:compact(b.text)}));
      return {boxes,y:parts[0].y,s:parts.map(b=>compact(b.text)).join(""),
        observations:observations.filter(o=>o.page===page && o.line===i+1)};
    });
    if(classification.documentTypeCode==="REAL_ESTATE_REGISTER")registry(rows);
    if(classification.documentTypeCode==="BUILDING_REGISTER")building(rows,page);
  }
}
