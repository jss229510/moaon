import {flattenPhoto,sparseScale,openHeaderBoxes} from './photo.mjs';
import {classify} from './classify.mjs';
import {propertyText} from './property-text.mjs';
import {enrichProperty} from './property-layout.mjs';
import {confirmsPrice} from './price-check.mjs';
import {compactLeaseDates} from './date-layout.mjs';
import {cleanRules} from './preprocess.mjs';
import {sensitive} from './privacy.mjs';
import {numbered} from './clauses.mjs';
import {leaseFields} from './lease.mjs';
import {tableRows} from './layout.mjs';
import { createCanvas, loadImage, GlobalFonts } from "@napi-rs/canvas";
import { PDFDocument } from "pdf-lib";
import { getDocument, Util } from "pdfjs-dist/legacy/build/pdf.mjs";
import { createWorker, PSM } from "tesseract.js";
import korean from "@tesseract.js-data/kor";
import { readFileSync } from "node:fs";

const attempt = Number(process.argv[2] || 0);
const input = readFileSync(0);
if (!input.length || input.length > 10485760) throw Error("size");
const pdf = input.subarray(0, 4).toString() === "%PDF";
const source = pdf ? await getDocument({ data: new Uint8Array(input), verbosity: 0,
  isEvalSupported: false, useSystemFonts: true, maxImageSize: 16000000, stopAtErrors: true }).promise : null;
const pages = source?.numPages ?? 1;
if (pages > 10) throw Error("pages");
const output = await PDFDocument.create();
let worker;
const pageTexts = [];
const pageRows = [];
const clauses = [];
const fields = {};
const font = GlobalFonts.has("Malgun Gothic") ? "Malgun Gothic" : "sans-serif";

// Rebuild the reading copy on a fresh canvas. No source pixels, attachments, text layer or EXIF are copied.
const title = /주택임대차|임대차계약서|건축물대장|등기사항|등기부등본|신고필증|이체확인증|납세증명서|공제증서|가족관계증명|재직증명|신분증|주민등록|운전면허증|소득금액증명|전입신고|확정일자|중개대상물|임대차정보|통장사본/;
const details = /보증금|관리비|월세|차임|임대차기간|계약금|중도금|잔금|주차비|특약|제\d+조|전기료|수도료|수리비|청소비|중도해지|반려|수선|임차주택|전세|공제기간|공제금액|이체금액|부여일|발급일|처리상태|거래일|유효기간/;
function extract(s, raster) {
  const t=s.replace(/\s/g,"");
  if(/^(이체금액|송금액)/.test(t)){
    const price=t.split(/입금계좌|계좌번호|연락처|예금주/)[0].match(/(?:\d{1,3}(?:,\d{3})+|\d{4,10}(?=원)|\d+(?=만원))/)?.[0];
    if(price)fields.transferWon??=String(Number(price.replaceAll(",",""))*(t.includes(price+"만원")?10000:1));
  }
  clauses.push(...numbered(s, raster));
}
async function recognize(image, mode) {
  worker ??= await createWorker("kor", 1, { langPath: korean.langPath, gzip: true, cacheMethod: "none" });
  await worker.setParameters({ tessedit_pageseg_mode: mode ?? [PSM.AUTO, PSM.SPARSE_TEXT, PSM.SINGLE_BLOCK, PSM.AUTO][attempt] });
  const { data } = await worker.recognize(image, {}, { blocks: true });
  return (data.blocks ?? []).flatMap(block => block.paragraphs.flatMap(p => p.lines.map(line => ({
    x: line.bbox.x0, y: line.bbox.y1, h: line.bbox.y1-line.bbox.y0,
    w: line.bbox.x1-line.bbox.x0, text: line.text.trim(),
    words:(line.words ?? []).map(w=>({text:w.text,x:w.bbox.x0,y:w.bbox.y1,
      w:w.bbox.x1-w.bbox.x0,h:w.bbox.y1-w.bbox.y0}))
  }))));
}
function group(items) {
  const rows = [];
  for (const item of items.sort((a,b) => a.y-b.y)) {
    let row = rows.at(-1);
    if (!row || Math.abs(row.y-item.y) > 6) {
      row = { y:item.y, parts:[] };
      rows.push(row);
    }
    row.parts.push(item);
  }
  return rows.map(row => row.parts.sort((a,b)=>a.x-b.x));
}
let appendix = false;
for (let n=1; n<=pages; n++) {
  const lines = [];
  const page = source && await source.getPage(n);
  if (!page && !(input[0]===0xff && input[1]===0xd8 || input.subarray(0,8).equals(Buffer.from("89504e470d0a1a0a","hex"))))
    throw Error("format");
  const image = !page && await loadImage(input);
  const size = page ? page.getViewport({scale:1}) : image;
  const scale = [2200,2050,1750,2200][attempt]/Math.max(size.width,size.height);
  const view = page && page.getViewport({scale});
  const width = Math.round(size.width*scale), height = Math.round(size.height*scale);
  if (!(Math.min(width,height)>180)) throw Error("dimensions");
  const render = createCanvas(width,height), ctx = render.getContext("2d");
  let items = [];
  if (page && attempt === 0) {
    const content = await page.getTextContent();
    items = content.items.filter(t => t.str?.trim()).map(t => {
      const m=Util.transform(view.transform,t.transform);
      return { x:m[4], y:m[5], h:t.height*scale, w:t.width*scale, text:t.str.trim() };
    });
  }
  const raster=items.map(i=>i.text).join("").length < 20;
  if (raster) {
    ctx.fillStyle="white";ctx.fillRect(0,0,width,height);
    if (page) await page.render({canvasContext:ctx,viewport:view}).promise;
    else ctx.drawImage(image,0,0,width,height);
    let boxed=false;
    if (attempt===0) {
      flattenPhoto(ctx,width,height);
      if (width>height) boxed=openHeaderBoxes(ctx,width,height);
    }
    const factor=attempt===0 && sparseScale(ctx,width,height);
    const mode=factor ? PSM.SINGLE_BLOCK : boxed ? PSM.SPARSE_TEXT : undefined;
    const ruleCount=!factor && cleanRules(ctx,width,height);
    if(ruleCount && attempt===0)compactLeaseDates(ctx,width,height);
    if (factor && factor<1) {
      const small=createCanvas(Math.round(width*factor),Math.round(height*factor));
      small.getContext("2d").drawImage(render,0,0,small.width,small.height);
      items=await recognize(small.toBuffer("image/png"),mode);
      for(const box of items.flatMap(i=>[i,...i.words])) {
        box.x*=width/small.width; box.w*=width/small.width;
        box.y*=height/small.height; box.h*=height/small.height;
      }
    } else items = await recognize(render.toBuffer("image/png"),mode);
  }
  if (!items.length) throw Error("unreadable");
  const clean = createCanvas(width,height), c=clean.getContext("2d");
  c.fillStyle="#fff"; c.fillRect(0,0,width,height);
  const original=group(items);
  pageRows.push(original);
  if(!appendix) {
    const rows=raster ? tableRows(items) : original.map(parts=>parts.map(p=>p.text).join(" ").normalize("NFKC"));
    const parsed=leaseFields(rows,raster ? (row,price)=>{
      const anchors=items.filter(i=>i.text.normalize("NFKC")===row);
      if(anchors.length!==1)return false;
      const box=anchors[0];
      // On long rows keep the account and payment-day cells outside the search.
      return confirmsPrice(ctx,{...box,w:Math.min(box.w,Math.floor(width*.40))},price);
    } : undefined,raster);
    for(const [key,val] of Object.entries(parsed))fields[key]??=val;
  }
  for (const parts of original) {
    const text = parts.map(p=>p.text).join(" ").trim().normalize("NFKC");
    const compact=text.replace(/\s/g,"");
    lines.push(text);
    if (/^(?:\[?별지\d+|계약갱신거절통지서)/.test(compact)) appendix = true;
    if (!appendix) extract(text, raster);
    const hide = sensitive(text) || !(title.test(compact) || details.test(compact) ||
      /^(\d+[.)]|[①-⑳])/.test(compact) && /임차|계약|납부|퇴거|실비|수리|주차|반려/.test(compact));
    // Never reprint the account details that can share a line with the rent.
    const amount = !appendix && hide && (/^(차임|월세)/.test(compact) ? ["월세",fields.monthlyRentWon]
      : /^\(정액인경우\)총액/.test(compact) ? ["관리비",fields.maintenanceFeeWon] : null);
    if (amount?.[1] && /^[1-9]\d{0,8}$/.test(amount[1]) && compact.includes(Number(amount[1]).toLocaleString("en-US"))) {
      c.font='23px "' + font + '"'; c.fillStyle="#151924";
      c.fillText(amount[0]+"   "+Number(amount[1]).toLocaleString("en-US")+"원",parts[0].x,parts[0].y);
      continue;
    }
    for (const {x,y,h,w,text:word} of parts) {
      const px=Math.min(48,Math.max(10,h));
      if (hide) {c.fillStyle="#414751"; c.fillRect(x,y-px*.8,Math.max(w,8),px*.84);}
      else {
        c.font=px+'px "' + font + '"'; c.fillStyle="#151924"; c.fillText(word,x,y,Math.max(w,6));
      }
    }
  }
  c.fillStyle="#42536d";c.font='14px "' + font + '"';c.fillText("MOAON  ·  마스킹 열람본   "+n+" / "+pages,16,height-8);
  const png = await output.embedPng(clean.toBuffer("image/png"));
  const dst = output.addPage([width/2,height/2]);
  dst.drawImage(png,{x:0,y:0,width:width/2,height:height/2});
  pageTexts.push(lines.join("\n").slice(0,80000));
  page?.cleanup();
}
await worker?.terminate();
await source?.destroy();
if (clauses.length) fields.specialClauses=clauses.join("\n").slice(0,3000);
if (fields.monthlyRentWon && Number(fields.monthlyRentWon)>0) fields.leaseType="MONTHLY";
else if(fields.monthlyRentWon==="0" && Number(fields.depositWon)>0) fields.leaseType="JEONSE";
const pdfBytes = await output.save();
if (pdfBytes.length > 10485760) throw Error("large");
const classification=classify(pageTexts);
const observations=propertyText(pageTexts,classification);
enrichProperty(observations,pageRows,classification);
// Do not forward lease clause guesses from other forms.
const values = classification.documentTypeCode==="TRANSFER_RECEIPT" ? {transferWon:fields.transferWon}
  : ["LEASE_CONTRACT","UNKNOWN"].includes(classification.documentTypeCode) ? fields : {};
process.stdout.write(JSON.stringify({ classification, observations, fields:values,
  pdf:Buffer.from(pdfBytes).toString("base64") }));
